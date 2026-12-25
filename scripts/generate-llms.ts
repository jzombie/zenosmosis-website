/**
 * Build-time generator for public/llms.txt and public/llms-full.txt.
 *
 * Data comes from OUR OWN internal representation — the same modules that
 * drive the site and the JSON-LD @graph in src/utils/structuredData.ts:
 *   1. src/config/appConfig.ts — site header, URLs, contact
 *   2. src/projects.ts          — curated hub projects, in hub order
 * Imported directly (native Node type-stripping), so formatting changes
 * in the sources can never break this script.
 *
 * Spliced in at build time per the portfolio graph
 * (https://github.com/jzombie/jzombie-graph, data/portfolio-graph.json):
 *   - Curated projects keep their hand-written descriptions (presentation copy wins).
 *   - The graph contributes topics, docs/crates homepage links, license, layer,
 *     and per-project dependency relations ("connects to" / "used by").
 *   - Graph-visible repos NOT in the curated list appear only in llms-full.txt,
 *     so llms.txt stays token-lean and mirrors the human hub 1:1.
 *
 * Offline safety: a failed fetch degrades to local-only data for ad-hoc builds,
 * but fails loudly under CI (`CI=true`, set by GitHub Actions) so a degraded
 * artifact can never deploy silently.
 *
 * llms.txt      — token-lean index. Mirrors the human hub 1:1.
 * llms-full.txt — complete variant. Full per-project detail, grouped by category.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import {
  ROOT,
  fetchGraph,
  repoId,
  resolveReleasePreview,
  isRedundantReleaseHeading,
  trackForTag,
} from './lib/build-utils.ts';
import type {
  PortfolioGraph,
  PortfolioGraphEdge,
  PortfolioGraphNode,
  PortfolioGraphRelease,
} from './lib/build-utils.ts';
import { projects } from '../src/projects.ts';
import { appConfig } from '../src/config/appConfig.ts';

const LLMS_PATH = join(ROOT, 'public', 'llms.txt');
const FULL_PATH = join(ROOT, 'public', 'llms-full.txt');

const repoUrl = (id: string): string => `https://github.com/${id}`;
const shortName = (id: string): string => id.replace(/^[^/]+\//, '');

/**
 * True when `value` parses as a URL whose host is exactly crates.io —
 * parsed-hostname comparison, not a substring match, so hosts merely
 * containing "crates.io" (evil-crates.io, crates.io.evil.example) do not
 * qualify (CodeQL js/incomplete-url-substring-sanitization). Unparseable
 * values are treated as non-crates.io.
 */
function isCratesIoUrl(value: string): boolean {
  try {
    // Scheme-less homepage strings (e.g. "crates.io/crates/foo") get an
    // https:// prefix so they parse instead of throwing. Trim first so
    // leading whitespace cannot break scheme detection.
    const trimmed = value.trim();
    const withScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const host = new URL(withScheme).hostname.replace(/\.$/, '');
    return host === 'crates.io' || host === 'www.crates.io';
  } catch {
    return false;
  }
}

/** Comma list of `[name](url) (kind)` for one side of an edge list. */
function edgeList(edges: PortfolioGraphEdge[], pick: (e: PortfolioGraphEdge) => string): string {
  return edges
    .map((e) => `[${shortName(pick(e))}](${repoUrl(pick(e))}) (${e.kind})`)
    .join(', ');
}

/** Latest release per track, most-recent first. */
function releasesPerTrack(
  node: PortfolioGraphNode | undefined,
  maxTracks = 4,
): Array<PortfolioGraphRelease & { track: string }> {
  const releases = Array.isArray(node?.recent_releases) ? node.recent_releases : [];
  const seen = new Set<string>();
  const out: Array<PortfolioGraphRelease & { track: string }> = [];
  for (const r of releases) {
    if (!r || typeof r.tag_name !== 'string') continue;
    const track = trackForTag(r.tag_name);
    if (seen.has(track)) continue;
    seen.add(track);
    out.push({ ...r, track });
    if (out.length >= maxTracks) break;
  }
  return out;
}



export async function generateLlms(graphInput?: PortfolioGraph | null) {
  if (!Array.isArray(projects) || projects.length === 0) {
    throw new Error('src/projects.ts exported no projects');
  }
  // Optional array fields may be absent on some projects — normalize.
  for (const p of projects) {
    p.languages ??= [];
    p.technologies ??= [];
    p.crates ??= [];
  }

  // No silent hardcoded fallbacks: fail loudly on missing config.
  const need = <T>(value: T, label: string): NonNullable<T> => {
    if (!value) throw new Error(`src/config/appConfig.ts is missing ${label}`);
    return value as NonNullable<T>;
  };
  const site = {
    name: need(appConfig.site?.name, 'site.name'),
    baseUrl: need(appConfig.site?.baseUrl, 'site.baseUrl'),
    blogPath: need(appConfig.site?.blogPath, 'site.blogPath'),
    contactEmail: need(appConfig.site?.contactEmail, 'site.contactEmail'),
    description: need(appConfig.site?.description, 'site.description'),
    author: need(appConfig.site?.author, 'site.author'),
    personalUsername: need(appConfig.github?.personalUsername, 'github.personalUsername'),
    organizationUsername: need(
      appConfig.github?.organizationUsername,
      'github.organizationUsername',
    ),
    personalCrateUser: need(appConfig.crates?.personalUsername, 'crates.personalUsername'),
  };
  // All authored copy lives in appConfig.llms — the script renders, never writes, prose.
  const copy = need(appConfig.llms, 'llms copy');
  const needCopy = (value: unknown, label: string): string => {
    if (typeof value !== 'string' || value.length === 0)
      throw new Error(`src/config/appConfig.ts is missing llms.${label}`);
    return value;
  };
  const audience = needCopy(copy.audience, 'audience');
  const blurbs = {
    home: needCopy(copy.homeBlurb, 'homeBlurb'),
    blog: needCopy(copy.blogBlurb, 'blogBlurb'),
    posts: needCopy(copy.postsBlurb, 'postsBlurb'),
    research: needCopy(copy.researchBlurb, 'researchBlurb'),
    studio: needCopy(copy.studioBlurb, 'studioBlurb'),
    crates: needCopy(copy.cratesBlurb, 'cratesBlurb'),
    rss: needCopy(copy.rssBlurb, 'rssBlurb'),
    atom: needCopy(copy.atomBlurb, 'atomBlurb'),
    json: needCopy(copy.jsonBlurb, 'jsonBlurb'),
    releasesRss: needCopy(copy.releasesRssBlurb, 'releasesRssBlurb'),
    releasesAtom: needCopy(copy.releasesAtomBlurb, 'releasesAtomBlurb'),
    releasesJson: needCopy(copy.releasesJsonBlurb, 'releasesJsonBlurb'),
    full: needCopy(copy.fullBlurb, 'fullBlurb'),
    contact: needCopy(copy.contactBlurb, 'contactBlurb'),
    noDescription: needCopy(copy.noDescription, 'noDescription'),
  };
  const fmt = (template: string, vars: Record<string, string>): string =>
    Object.entries(vars).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v), template);
  const text = (key: keyof typeof copy): string => needCopy(copy[key], key);
  const headings = {
    main: text('mainHeading'),
    projects: text('projectsHeading'),
    profiles: text('profilesHeading'),
    optional: text('optionalHeading'),
    more: text('moreHeading'),
  };
  const labels = {
    languages: text('languagesLabel'),
    stack: text('stackLabel'),
    crate: text('crateLabel'),
    docs: text('docsLabel'),
    topics: text('topicsLabel'),
    license: text('licenseLabel'),
    layer: text('layerLabel'),
    language: text('languageLabel'),
    homepage: text('homepageLabel'),
    connectsTo: text('connectsToLabel'),
    usedBy: text('usedByLabel'),
    stars: text('starsLabel'),
    updated: text('updatedLabel'),
    release: text('releaseLabel'),
  };
  const templates = {
    intro: text('introTemplate'),
    fullIntro: text('fullIntroTemplate'),
    graphNote: text('graphNoteTemplate'),
    graphOffline: text('graphOfflineNote'),
  };
  const { baseUrl, blogPath } = site;
  const postsUrl = `${blogPath.replace(/\/$/, '')}/posts`;

  // Graceful degradation locally; fatal under CI so degraded output can't deploy silently.
  // Object = injected single-fetch snapshot; undefined = standalone CLI (fetch
  // live); null = upstream already failed (never refetch, degrade locally).
  let graph = graphInput ?? null;
  if (graph === null && graphInput === undefined) {
    try {
      graph = await fetchGraph();
    } catch (err) {
      if (process.env.CI) {
        throw new Error(`portfolio graph fetch failed: ${(err as Error).message}`, { cause: err });
      }
      console.warn(`[llms] graph fetch failed (${(err as Error).message}); local data only.`);
    }
  }

  const nodes = new Map((graph?.nodes ?? []).map((n) => [n.id, n]));
  const visible = (graph?.nodes ?? []).filter((n) => n.visible);
  const curatedIds = new Set(projects.map((p) => repoId(p.repoUrl)));

  if (graph) {
    for (const p of projects) {
      if (!nodes.has(repoId(p.repoUrl))) {
        console.warn(`[llms] curated project has no graph node: ${p.repoUrl}`);
      }
    }
  }

  const extra = visible
    .filter((n) => !curatedIds.has(n.id))
    .sort((a, b) => a.id.localeCompare(b.id));

  const visibleIds = new Set(visible.map((n) => n.id));
  const edges = (graph?.edges ?? [])
    .filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target))
    .sort((a, b) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target));

  const outgoing = new Map<string, PortfolioGraphEdge[]>();
  const incoming = new Map<string, PortfolioGraphEdge[]>();
  for (const e of edges) {
    const out = outgoing.get(e.source);
    if (out) out.push(e);
    else outgoing.set(e.source, [e]);
    const inc = incoming.get(e.target);
    if (inc) inc.push(e);
    else incoming.set(e.target, [e]);
  }

  // Derived from the curated data, not hand-enumerated: stays correct
  // when project categories change in src/projects.ts.
  const categories = [...new Set(projects.map((p) => p.category || 'Other'))];
  const scope = categories.join(', ');

  // ---------------- llms.txt (token-lean index; mirrors the hub) ----------------
  const llms: string[] = [];
  llms.push(`# ${site.name}`, '');
  llms.push(`> ${site.description} ${audience}`, '');
  llms.push(
    fmt(templates.intro, {
      name: site.name,
      author: site.author,
      baseUrl,
      blogPath,
      scope,
      contactEmail: site.contactEmail,
    }),
    '',
  );
  llms.push(`## ${headings.main}`, '');
  llms.push(
    `- [${site.name} home](${baseUrl}): ${blurbs.home}`,
    `- [Blog](${blogPath}): ${blurbs.blog}`,
    `- [All posts](${postsUrl}): ${blurbs.posts}`,
    '',
  );
  llms.push(`## ${headings.projects}`, '');
  for (const p of projects) {
    llms.push(`- [${p.name}](${p.repoUrl}): ${p.description}`);
  }
  llms.push('', `## ${headings.profiles}`, '');
  llms.push(
    `- [GitHub Research](https://github.com/${site.personalUsername}): ${blurbs.research}`,
    `- [GitHub Studio](https://github.com/${site.organizationUsername}): ${blurbs.studio}`,
    `- [crates.io](https://crates.io/users/${site.personalCrateUser}?sort=downloads): ${blurbs.crates}`,
    '',
  );
  llms.push(`## ${headings.optional}`, '');
  llms.push(
    `- [Activity RSS](${blogPath}/activity.xml): ${blurbs.rss}`,
    `- [Activity Atom](${blogPath}/activity.atom): ${blurbs.atom}`,
    `- [Activity JSON](${blogPath}/activity.json): ${blurbs.json}`,
    `- [Releases RSS](${baseUrl}/releases.xml): ${blurbs.releasesRss}`,
    `- [Releases Atom](${baseUrl}/releases.atom): ${blurbs.releasesAtom}`,
    `- [Releases JSON](${baseUrl}/releases.json): ${blurbs.releasesJson}`,
    `- [Full portfolio content](${baseUrl}/llms-full.txt): ${blurbs.full}`,
    `- [Contact](mailto:${site.contactEmail}): ${blurbs.contact}`,
    '',
  );

  // ---------------- llms-full.txt (complete variant) ----------------
  const full: string[] = [];
  full.push(`# ${site.name}`, '');
  full.push(`> ${site.description} ${audience}`, '');
  const graphNote = graph
    ? fmt(templates.graphNote, {
        schemaVersion: String(graph.schema_version),
        generatedAt: String(graph.generated_at ?? ''),
      })
    : templates.graphOffline;
  full.push(
    fmt(templates.fullIntro, {
      name: site.name,
      author: site.author,
      baseUrl,
      blogPath,
      graphNote,
    }),
    '',
  );
  full.push(`## ${headings.main}`, '');
  full.push(
    `- [${site.name} home](${baseUrl}): ${blurbs.home}`,
    `- [Blog](${blogPath}): ${blurbs.blog}`,
    `- [All posts](${postsUrl}): ${blurbs.posts}`,
    '',
  );
  for (const cat of categories) {
    full.push(`## ${cat}`, '');
    for (const p of projects.filter((x) => (x.category || 'Other') === cat)) {
      full.push(`- [${p.name}](${p.repoUrl}): ${p.description}`);
      const node = nodes.get(repoId(p.repoUrl));
      if (p.languages.length) full.push(`  - ${labels.languages}: ${p.languages.join(', ')}`);
      if (p.technologies.length)
        full.push(`  - ${labels.stack}: ${p.technologies.join(', ')}`);
      for (const c of p.crates ?? []) full.push(`  - ${labels.crate}: https://crates.io/crates/${c}`);
      if (node) {
        if (typeof node.stars === 'number' && node.stars > 0) {
          full.push(`  - ${labels.stars}: ${node.stars}`);
        }
        if (typeof node.pushed_at === 'string') {
          full.push(`  - ${labels.updated}: ${node.pushed_at}`);
        }
        const latests = releasesPerTrack(node);
        for (const latest of latests) {
          const when = latest.published_at ? ` (${latest.published_at})` : '';
          const where = latest.url ? ` ${latest.url}` : '';
          const track = latest.track ? ` (${latest.track})` : '';
          full.push(`  - ${labels.release}${track}: ${latest.tag_name}${when}${where}`);
          // Same resolved preview source as the snapshot/feeds (upstream
          // changelog, else classified changelog section, else body) so the
          // flat 1200-char budget carries changelog content instead of
          // being spent on Install/Usage boilerplate at the head.
          const resolved = resolveReleasePreview(latest);
          let rawDesc = resolved?.source ?? '';
          // Preserve picked-section context the body omits (QEMU's
          // "System emulation") — unless the heading is a version or
          // release-notes heading already stated on the release line.
          if (rawDesc && resolved?.heading && !isRedundantReleaseHeading(resolved.heading)) {
            rawDesc = `## ${resolved.heading}\n\n${rawDesc}`;
          }
          if (rawDesc) {
            // Single-line continuation so the file stays one-fact-per-line;
            // llms-full is the complete variant, so allow generous length.
            const flat = rawDesc.replace(/\s+/g, ' ').trim();
            const capped = flat.length > 1200 ? `${flat.slice(0, 1200).trimEnd()}…` : flat;
            full.push(`    ${capped}`);
          }
        }
        if (node.homepage && !isCratesIoUrl(node.homepage)) {
          full.push(`  - ${labels.docs}: ${node.homepage}`);
        }
        if (node.topics?.length) full.push(`  - ${labels.topics}: ${node.topics.join(', ')}`);
        if (node.license) full.push(`  - ${labels.license}: ${node.license}`);
        if (node.layer?.length) full.push(`  - ${labels.layer}: ${node.layer.join('+')}`);
      }
      const out = outgoing.get(repoId(p.repoUrl)) ?? [];
      const inc = incoming.get(repoId(p.repoUrl)) ?? [];
      if (out.length) full.push(`  - ${labels.connectsTo}: ${edgeList(out, (e) => e.target)}`);
      if (inc.length) full.push(`  - ${labels.usedBy}: ${edgeList(inc, (e) => e.source)}`);
    }
    full.push('');
  }
  if (extra.length > 0) {
    full.push(`## ${headings.more}`, '');
    for (const n of extra) {
      const url = `https://github.com/${n.id}`;
      full.push(`- [${n.name}](${url}): ${n.description || blurbs.noDescription}`);
      if (n.language) full.push(`  - ${labels.language}: ${n.language}`);
      if (n.homepage) full.push(`  - ${labels.homepage}: ${n.homepage}`);
      if (n.topics?.length) full.push(`  - ${labels.topics}: ${n.topics.join(', ')}`);
      if (n.license) full.push(`  - ${labels.license}: ${n.license}`);
      if (n.layer?.length) full.push(`  - ${labels.layer}: ${n.layer.join('+')}`);
      const out = outgoing.get(n.id) ?? [];
      const inc = incoming.get(n.id) ?? [];
      if (out.length) full.push(`  - ${labels.connectsTo}: ${edgeList(out, (e) => e.target)}`);
      if (inc.length) full.push(`  - ${labels.usedBy}: ${edgeList(inc, (e) => e.source)}`);
    }
    full.push('');
  }
  full.push(`## ${headings.profiles}`, '');
  full.push(
    `- [GitHub Research](https://github.com/${site.personalUsername}): ${blurbs.research}`,
    `- [GitHub Studio](https://github.com/${site.organizationUsername}): ${blurbs.studio}`,
    `- [crates.io](https://crates.io/users/${site.personalCrateUser}?sort=downloads): ${blurbs.crates}`,
    `- [Contact](mailto:${site.contactEmail}): ${blurbs.contact}`,
    '',
  );

  writeFileSync(LLMS_PATH, llms.join('\n'));
  writeFileSync(FULL_PATH, full.join('\n'));
  console.log(
    `[llms] wrote llms.txt (${projects.length} curated) and llms-full.txt (${categories.length} categories${graph ? `, ${extra.length} extra visible, ${edges.length} edges` : ', graph unreachable'})`,
  );
}

// CLI entry: `node scripts/generate-llms.ts`. No-op when imported.
if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  generateLlms().catch((err: unknown) => {
    console.error(`[llms] ${(err as Error).message}`);
    process.exit(1);
  });
}
