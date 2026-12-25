/**
 * Fetch portfolio-graph.json at build time and trim it to what the
 * website actually renders.
 *
 * Reads the full graph (jzombie-graph nightly artifact) and writes
 * src/data/graphSnapshot.ts — a tiny checked-in snapshot that SSR,
 * JSON-LD, and llms-full.txt all share. The full graph is ~13k lines;
 * this file stays under ~15 projects.
 *
 * Offline safety: keep the last good snapshot for ad-hoc builds, fail
 * loudly under CI so a degraded artifact can never deploy silently.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import {
  ROOT,
  fetchGraph,
  repoId,
  trackForTag,
  renderSanitizedBlocks,
  pickPreviewBlocks,
  joinBlocksText,
  resolveReleasePreview,
  leadingBoilerplateTextLength,
  releaseFullSource,
  excerpt,
} from './lib/build-utils.ts';
import type { PortfolioGraph, PortfolioGraphNode, PortfolioGraphRelease } from './lib/build-utils.ts';
import { projects } from '../src/projects.ts';

const OUT_PATH = join(ROOT, 'src', 'data', 'graphSnapshot.ts');

/** Plain-text lengths baked into the snapshot (chars, Unicode code points). */
const PREVIEW_CAP = 220;
const FULL_TEXT_CAP = 4000;

interface TrimmedRelease {
  tag: string;
  name: string;
  publishedAt: string | null;
  url: string | null;
  track: string;
  /**
   * Display-ready preview: first substantive block of the preview source
   * (upstream changelog, else the classified changelog section, else the body).
   */
  preview: string | null;
  /** Display-ready full notes as sanitized HTML (headings demoted). */
  fullHtml: string | null;
  /** True when the full-notes text exceeds the text budget. */
  wasCapped: boolean;
  /** False when the full notes add nothing over the preview. */
  hasMore: boolean;
}

/** Exported for unit tests (scripts/lib/build-utils.test.ts). */
export function trimRelease(r: PortfolioGraphRelease): TrimmedRelease {
  // Parse once per distinct source at build time with the real markdown
  // pipeline — the client renders these strings verbatim, so no
  // client-side parsing is needed. resolveReleasePreview supplies the
  // already-parsed preview blocks (upstream changelog, else the
  // classified changelog section, else the whole body); full notes
  // always render the whole body via releaseFullSource.
  const resolved = resolveReleasePreview(r);
  const previewBlocks = resolved?.blocks ?? [];
  const fullSource = releaseFullSource(r);
  const fullBlocks =
    fullSource !== null && resolved !== null && fullSource === resolved.source
      ? previewBlocks
      : fullSource
        ? renderSanitizedBlocks(fullSource)
        : [];
  const previewContributors = pickPreviewBlocks(previewBlocks, PREVIEW_CAP);
  // Derive the text from the same picked blocks (no second pick pass);
  // fall back to all blocks joined, mirroring pickPreviewText.
  const previewText = joinBlocksText(previewContributors.length > 0 ? previewContributors : previewBlocks);
  const preview = previewText ? excerpt(previewText, PREVIEW_CAP) : null;
  // Full HTML capped by text budget at block granularity so tags are
  // never sliced mid-element. The first block is always kept. Leading
  // boilerplate sections (install/usage/…) are exempt from the budget so
  // they cannot starve the changelog out of the cap.
  const effectiveCap = FULL_TEXT_CAP + leadingBoilerplateTextLength(r);
  let used = 0;
  const htmlParts: string[] = [];
  const cappedBlocks: typeof fullBlocks = [];
  let idx = 0;
  for (; idx < fullBlocks.length; idx++) {
    if (used >= effectiveCap && htmlParts.length > 0) break;
    const b = fullBlocks[idx];
    htmlParts.push(b.html);
    cappedBlocks.push(b);
    used += Array.from(b.text).length + 1;
  }
  // Invariant for section-sourced previews: every contributing preview
  // block must appear in fullHtml, in order. The leading-boilerplate
  // exemption normally guarantees this; if the cap still cuts before a
  // contributor (e.g. a huge headless preamble precedes the section),
  // extend the cap in order through the last contributor — never append
  // out-of-order fragments. Upstream/whole-body previews are exempt:
  // their text is not guaranteed to exist verbatim in the body.
  const fromSection = resolved?.fromSection ?? false;
  if (fromSection && previewContributors.length > 0 && idx < fullBlocks.length) {
    // Single pre-scan: find the last not-yet-included block matching a
    // missing contributor, then extend only through it. Bounded — when
    // isolated-section rendering diverges from full-document rendering
    // (e.g. a reference link whose definition lives at the bottom of the
    // body), no block matches, idx stays put, and the cap holds instead
    // of draining the document.
    const present = new Set(cappedBlocks.map((b) => b.text));
    const missing = new Set(
      previewContributors.map((b) => b.text).filter((t) => !present.has(t)),
    );
    let targetIdx = -1;
    if (missing.size > 0) {
      for (let i = idx; i < fullBlocks.length; i++) {
        if (missing.has(fullBlocks[i].text)) targetIdx = i;
      }
    }
    while (targetIdx >= idx) {
      const b = fullBlocks[idx];
      htmlParts.push(b.html);
      cappedBlocks.push(b);
      idx += 1;
    }
  }
  // True only when blocks were actually dropped — total text overshooting
  // the cap via the final included block is not a cap.
  const wasCapped = idx < fullBlocks.length;
  const fullHtml = htmlParts.length > 0 ? htmlParts.join('\n') : null;
  const fullText = fullBlocks
    .map((b) => b.text)
    .filter(Boolean)
    .join(' ');
  const hasMore = Boolean(preview && fullText && fullText !== preview);
  return {
    tag: r.tag_name,
    name: typeof r.name === 'string' ? r.name : r.tag_name,
    publishedAt: typeof r.published_at === 'string' ? r.published_at : null,
    url: typeof r.url === 'string' ? r.url : null,
    track: trackForTag(r.tag_name),
    preview,
    fullHtml,
    wasCapped,
    hasMore,
  };
}

/**
 * Latest release per track, most-recent first, capped so the snapshot
 * stays small. Single-track repos collapse to one entry with track "".
 */
function trimReleases(node: PortfolioGraphNode | undefined, maxTracks = 4): TrimmedRelease[] {
  const releases = Array.isArray(node?.recent_releases) ? node.recent_releases : [];
  const seen = new Set<string>();
  const out: TrimmedRelease[] = [];
  for (const r of releases) {
    if (!r || typeof r.tag_name !== 'string') continue;
    const track = trackForTag(r.tag_name);
    if (seen.has(track)) continue;
    seen.add(track);
    out.push(trimRelease(r));
    if (out.length >= maxTracks) break;
  }
  return out;
}

interface TrimmedProject {
  stars: number;
  pushedAt: string | null;
  releasesTotal: number;
  releases: TrimmedRelease[];
  description: string | null;
  /** Hottest-first display languages (top breakdown bytes, max 3). */
  languages: string[];
}

function displayLanguages(n: PortfolioGraphNode | undefined): string[] {
  if (!n) return [];
  const breakdown = n.languages;
  if (breakdown && typeof breakdown === 'object' && !Array.isArray(breakdown)) {
    const ranked = Object.entries(breakdown)
      .filter(([lang, bytes]) => {
        const name = typeof lang === 'string' ? lang.trim() : '';
        return (
          name.length > 0 &&
          typeof bytes === 'number' &&
          Number.isFinite(bytes) &&
          bytes > 0
        );
      })
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([lang]) => lang.trim())
      .slice(0, 3);
    if (ranked.length > 0) return ranked;
  }
  const primary = typeof n.language === 'string' ? n.language.trim() : '';
  return primary ? [primary] : [];
}

function trimNode(n: PortfolioGraphNode | undefined): TrimmedProject | null {
  if (!n) return null;
  return {
    stars: typeof n.stars === 'number' ? n.stars : 0,
    pushedAt: typeof n.pushed_at === 'string' ? n.pushed_at : null,
    releasesTotal: typeof n.releases_total === 'number' ? n.releases_total : 0,
    releases: trimReleases(n),
    description: typeof n.description === 'string' && n.description.trim() ? n.description.trim() : null,
    languages: displayLanguages(n),
  };
}

/**
 * Trim the portfolio graph to the checked-in snapshot.
 *
 * @param graphInput injected single-fetch snapshot (object), live fetch
 *   (undefined = standalone CLI), or offline fallback (null = upstream
 *   already failed — never refetch, go straight to the local path).
 */
export async function fetchGraphSnapshot(graphInput?: PortfolioGraph | null) {
  let graph = graphInput ?? null;
  if (graph === null && graphInput === undefined) {
    try {
      graph = await fetchGraph();
    } catch (err) {
      if (process.env.CI) {
        throw new Error(`portfolio graph fetch failed: ${(err as Error).message}`, { cause: err });
      }
      if (existsSync(OUT_PATH)) {
        console.warn(`[graph] fetch failed (${(err as Error).message}); keeping last snapshot.`);
        return null;
      }
      throw new Error(`portfolio graph fetch failed and no snapshot exists: ${(err as Error).message}`, { cause: err });
    }
  }
  if (graph === null) {
    if (process.env.CI) {
      throw new Error('portfolio graph fetch failed and no snapshot input was provided.');
    }
    if (existsSync(OUT_PATH)) {
      console.warn('[graph] no graph input; keeping last snapshot.');
      return null;
    }
    throw new Error('portfolio graph unavailable and no snapshot exists.');
  }

  const nodes = new Map((graph.nodes ?? []).map((n) => [n.id, n]));
  // Curated ids come from our own projects.ts — same source the hub renders.
  const ids = [...new Set(projects.map((p) => repoId(p.repoUrl)))];

  const trimmedProjects: Record<string, TrimmedProject> = {};
  for (const id of ids) {
    const trimmed = trimNode(nodes.get(id));
    if (trimmed) trimmedProjects[id] = trimmed;
    else console.warn(`[graph] curated project has no graph node: ${id}`);
  }

  const snapshot = {
    schemaVersion: graph.schema_version ?? null,
    generatedAt: graph.generated_at ?? null,
    projects: trimmedProjects,
  };

  mkdirSync(join(ROOT, 'src', 'data'), { recursive: true });
  const body = `// GENERATED by scripts/fetch-graph.ts — do not edit by hand.\n// Trimmed from portfolio-graph.json schema v${snapshot.schemaVersion}, generated ${snapshot.generatedAt}.\nexport const graphSnapshot = ${JSON.stringify(snapshot, null, 2)} as const;\n`;
  writeFileSync(OUT_PATH, body);
  console.log(
    `[graph] wrote src/data/graphSnapshot.ts (${ids.length} curated, schema v${snapshot.schemaVersion}, ${snapshot.generatedAt})`,
  );
  return snapshot;
}

// CLI entry: `node scripts/fetch-graph.ts`. No-op when imported.
if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  fetchGraphSnapshot().catch((err: unknown) => {
    console.error(`[graph] ${(err as Error).message}`);
    process.exit(1);
  });
}
