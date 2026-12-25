/**
 * Build-time generator for public/releases.{xml,atom,json}.
 *
 * A self-writing feed: every `npm run build` (and therefore every
 * nightly-refresh + deploy) rebuilds it from fresh data, so no daemon
 * or manual step is needed.
 *
 * Contents (merged timeline, newest first, capped at MAX_ITEMS with a
 * reserved minimum quota of blog posts; scratch/test repos excluded):
 *   1. GitHub releases from the portfolio graph
 *      (https://github.com/jzombie/jzombie-graph, data/portfolio-graph.json).
 *      Uses the FULL `recent_releases` arrays (10 per repo), not the
 *      latest-per-track trim in src/data/graphSnapshot.ts, so the feed
 *      carries real history instead of just 4 items.
 *   2. Blog posts fetched from https://blog.zenosmosis.com/activity.json
 *      (same JSON Feed the blog already publishes).
 *
 * Determinism: feed-level timestamps derive from the newest item
 * (falling back to the graph's `generated_at` only for an empty
 * timeline), never wall-clock time, so re-running the build against
 * unchanged inputs is a zero-byte diff.
 *
 * Offline safety: a failed graph fetch falls back to the checked-in
 * graphSnapshot (thinner, latest-per-track only). A failed blog fetch is
 * fatal under CI; locally it reuses previously committed `post` items
 * from public/releases.json (releases-only when none exist). Degraded
 * modes are reported via console only — never baked into feedDesc.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import {
  ROOT,
  fetchGraph,
  fetchJson,
  repoId,
  trackForTag,
  stripHtml,
  sanitizeText,
  collapseWs,
  extractReleasePreview,
  excerpt,
  escapeXml,
} from './lib/build-utils.ts';
import type {
  BlogFeed,
  BlogFeedPost,
  PortfolioGraph,
  PortfolioGraphRelease,
} from './lib/build-utils.ts';
import { projects } from '../src/projects.ts';
import { appConfig } from '../src/config/appConfig.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
if (ROOT !== join(__dirname, '..')) throw new Error('build-utils ROOT mismatch');

const RSS_PATH = join(ROOT, 'public', 'releases.xml');
const ATOM_PATH = join(ROOT, 'public', 'releases.atom');
const JSON_PATH = join(ROOT, 'public', 'releases.json');

const MAX_ITEMS = 50;
const DESCRIPTION_EXCERPT = 280;
const FALLBACK_EPOCH = '1970-01-01T00:00:00.000Z';
/** Long-form posts the merged cap must never evict (when that many exist). */
const POST_MIN_ITEMS = 10;
/** Scratch/test repos whose releases never belong in production feeds. */
const FEED_EXCLUDED_REPOS = new Set(['jzombie/temp-hello-world-autorelease']);

interface FeedItem {
  kind: 'release' | 'post';
  title: string;
  url: string;
  publishedDate: string;
  updatedDate: string;
  description: string;
  tags: string[];
}

/** Loose shape for injected (test) blog items; normalized on intake. */
interface BlogItemInput {
  kind?: unknown;
  title?: unknown;
  url?: unknown;
  publishedDate?: unknown;
  updatedDate?: unknown;
  date?: unknown;
  description?: unknown;
  tags?: unknown;
}

/** Canonical UTC ISO-8601 string, or null. All comparisons use these. */
function validIsoDate(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/**
 * Resolve to an absolute http(s) URL, or null. Blank/whitespace input is
 * rejected before WHATWG resolution (which would otherwise return the
 * base root); anything non-http(s) is dropped.
 */
function toAbsoluteHttpUrl(raw: unknown, base: string): string | null {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return null;
  try {
    const u = new URL(s, base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.href;
  } catch {
    return null;
  }
}

/** Blog description priority: authored summary > plain text > stripped HTML. */
function blogDescription(post: BlogFeedPost): string {
  const clean = (raw: string): string => sanitizeText(raw.replace(/\s+/g, ' ').trim());
  const summary = typeof post?.summary === 'string' ? clean(post.summary) : '';
  if (summary) return excerpt(summary, DESCRIPTION_EXCERPT);
  const text = typeof post?.content_text === 'string' ? clean(post.content_text) : '';
  if (text) return excerpt(text, DESCRIPTION_EXCERPT);
  return excerpt(stripHtml(post?.content_html ?? ''), DESCRIPTION_EXCERPT);
}

/**
 * Read previously committed `post` items from public/releases.json so a
 * transient blog outage never wipes blog entries from a LOCAL merged feed.
 * Local-only fallback: CI callers fail fast instead (see below).
 * Returns [] when no committed feed exists yet. Committed JSON is capped
 * at MAX_ITEMS, so this is a best-effort store, not an archive.
 */
function readCommittedPosts(blogBase: string): FeedItem[] {
  try {
    if (!existsSync(JSON_PATH)) return [];
    const prev = JSON.parse(readFileSync(JSON_PATH, 'utf-8')) as BlogFeed & {
      items?: Array<{
        id?: unknown;
        url?: unknown;
        title?: unknown;
        content_text?: unknown;
        date_published?: unknown;
        date_modified?: unknown;
        tags?: unknown;
      }>;
    };
    const out: FeedItem[] = [];
    for (const it of prev?.items ?? []) {
      const tags = Array.isArray(it?.tags) ? it.tags.map((t) => sanitizeText(String(t))) : [];
      if (!tags.includes('post')) continue;
      if (typeof it?.url !== 'string' || typeof it?.title !== 'string') continue;
      const url = toAbsoluteHttpUrl(it.url, blogBase);
      if (!url) continue;
      const published = validIsoDate(it?.date_published);
      if (!published) continue;
      out.push({
        kind: 'post',
        title: sanitizeText(it.title),
        url,
        publishedDate: published,
        updatedDate: validIsoDate(it?.date_modified) ?? published,
        description:
          excerpt(
            sanitizeText(
              String(typeof it?.content_text === 'string' ? it.content_text : '').replace(/\s+/g, ' ').trim(),
            ),
            DESCRIPTION_EXCERPT,
          ) || sanitizeText(it.title),
        tags: tags.filter((t) => t !== 'post'),
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** One <category> per tag for RSS, one <category term> per tag for Atom. */
function categoriesXml(mode: 'rss' | 'atom', tags: string[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tags) {
    if (typeof t !== 'string' || t === '' || seen.has(t)) continue;
    seen.add(t);
    out.push(
      mode === 'atom'
        ? `    <category term="${escapeXml(t)}" />`
        : `      <category>${escapeXml(t)}</category>`,
    );
  }
  return out.join('\n');
}

/**
 * Merge releases + posts into the capped, deduplicated, newest-first
 * feed timeline, with a reserved minimum post quota: a burst of
 * alpha/patch releases cannot flush long-form posts out of the cap
 * (backfill newest missing posts, evicting oldest releases). Pure —
 * exported for unit tests (scripts/lib/build-utils.test.ts).
 */
export function mergeFeedItems(
  releaseItems: FeedItem[],
  blogItems: FeedItem[],
  maxItems: number = MAX_ITEMS,
  postMinItems: number = POST_MIN_ITEMS,
): FeedItem[] {
  const byRecency = (a: FeedItem, b: FeedItem): number =>
    Date.parse(b.publishedDate) - Date.parse(a.publishedDate) ||
    (a.url < b.url ? -1 : a.url > b.url ? 1 : 0);
  const seenUrls = new Set<string>();
  const deduped: FeedItem[] = [];
  for (const it of [...releaseItems, ...blogItems].sort(byRecency)) {
    if (seenUrls.has(it.url)) continue;
    seenUrls.add(it.url);
    deduped.push(it);
  }
  const items = deduped.slice(0, maxItems);
  const postCount = items.filter((it) => it.kind === 'post').length;
  // Clamp to maxItems and to the *deduplicated* post count: pre-dedup
  // blogItems.length can exceed both, letting missingPosts outnumber the
  // evictable releases and pushing the result past maxItems.
  const dedupedPostCount = deduped.filter((it) => it.kind === 'post').length;
  const postQuota = Math.min(postMinItems, maxItems, dedupedPostCount);
  if (postCount >= postQuota) return items;
  const keptUrls = new Set(items.map((it) => it.url));
  const missingPosts = deduped
    .filter((it) => it.kind === 'post' && !keptUrls.has(it.url))
    .slice(0, postQuota - postCount);
  let evict = missingPosts.length;
  const trimmed = [...items];
  for (let i = trimmed.length - 1; i >= 0 && evict > 0; i--) {
    if (trimmed[i].kind === 'release') {
      trimmed.splice(i, 1);
      evict -= 1;
    }
  }
  return [...trimmed, ...missingPosts].sort(byRecency);
}

export async function generateFeeds({
  graph: graphInput,
  blogFeed: blogInput,
}: {
  graph?: PortfolioGraph | null;
  blogFeed?: BlogItemInput[] | null;
} = {}): Promise<{ items: number; releases: number; posts: number; feedDate: string; contentDate: string | null }> {
  const site = {
    name: sanitizeText(appConfig.site?.name ?? 'zenOSmosis'),
    baseUrl: (appConfig.site?.baseUrl ?? 'https://zenosmosis.com').replace(/\/$/, ''),
    blogPath: (appConfig.site?.blogPath ?? 'https://blog.zenosmosis.com').replace(/\/$/, ''),
    author: sanitizeText(appConfig.site?.author ?? 'Jeremy Harris'),
    contactEmail: sanitizeText(appConfig.site?.contactEmail ?? 'info@zenosmosis.com'),
  };
  const feedUrlBase = site.baseUrl;
  const displayByRepo = new Map(projects.map((p) => [repoId(p.repoUrl), p.name]));

  // 1. Graph releases — injected single-fetch snapshot (object), live fetch
  //    (undefined = standalone CLI), or checked-in snapshot fallback (null =
  //    upstream already failed, e.g. build.ts offline path — never refetch).
  let graph = graphInput ?? null;
  if (graph === null && graphInput === undefined) {
    try {
      graph = await fetchGraph();
    } catch (err) {
      console.warn(`[feeds] graph fetch failed (${(err as Error).message}); falling back to snapshot.`);
    }
  }
  let graphOffline = false;
  if (graph === null) {
    if (process.env.CI) {
      throw new Error('portfolio graph fetch failed and no snapshot input was provided.');
    }
    if (graphInput !== undefined) {
      console.warn('[feeds] no graph input; falling back to snapshot.');
    }
    graphOffline = true;
    try {
      // Dynamic import strictly inside the offline fallback: the snapshot
      // is generated by prepare-data.ts before tsc, so static imports here
      // would couple module load to a generated file (and crash clean
      // checkouts before generation runs).
      const { graphSnapshot: snap } = await import('../src/data/graphSnapshot.ts');
      type SnapshotRelease = {
        tag: string;
        name: string;
        publishedAt: string | null;
        url: string | null;
        preview: string | null;
        fullHtml: string | null;
      };
      graph = {
        nodes: Object.entries(snap.projects).map(([id, p]) => ({
          id,
          name: id.split('/')[1] ?? id,
          visible: true,
          // Snapshot stores display-ready plain-text previews; the feed
          // pipeline reuses `preview` as the release summary (already
          // single-line, no markdown parsing needed — see below).
          recent_releases: ((p.releases ?? []) as readonly SnapshotRelease[]).map(
            (r): PortfolioGraphRelease => ({
              tag_name: r.tag,
              name: r.name,
              published_at: r.publishedAt,
              url: r.url,
              description: r.preview ?? null,
              upstream_release_notes: null,
            }),
          ),
        })),
      };
    } catch {
      graph = { nodes: [] };
    }
  }

  const releaseItems: FeedItem[] = [];
  for (const node of graph.nodes ?? []) {
    const releases = Array.isArray(node?.recent_releases) ? node.recent_releases : [];
    if (releases.length === 0) continue;
    // Curated hub projects + any other visible graph node with releases,
    // minus explicit scratch/test-repo exclusions.
    if (FEED_EXCLUDED_REPOS.has(node.id)) continue;
    if (!node.visible && !displayByRepo.has(node.id)) continue;
    const display = displayByRepo.get(node.id) ?? node.name ?? node.id;
    for (const r of releases) {
      if (!r || typeof r.tag_name !== 'string' || !r.tag_name.trim()) continue;
      const publishedDate = validIsoDate(r.published_at);
      if (!publishedDate) continue;
      const rawUrl = typeof r.url === 'string' && r.url.trim() ? r.url.trim() : '';
      const url = toAbsoluteHttpUrl(
        rawUrl || `https://github.com/${node.id}/releases/tag/${encodeURIComponent(r.tag_name)}`,
        feedUrlBase,
      );
      if (!url) continue;
      const name = typeof r.name === 'string' ? r.name : r.tag_name;
      const title = sanitizeText(
        name && name !== r.tag_name ? `${display} ${r.tag_name} — ${name}` : `${display} ${r.tag_name}`,
      );
      const track = trackForTag(r.tag_name);
      // One shared preview extraction with the site snapshot (upstream
      // changelog, else classified changelog section, else body; same
      // Source:/heading/code stripping) so online feeds, offline feeds,
      // and the snapshot agree up to the length cap. Offline snapshot
      // data is already display-ready plain text — never run it back
      // through the markdown pipeline (code-span backticks are gone, so
      // `<arch>`-style placeholders would parse as HTML tags and be
      // stripped). Collapse whitespace directly there instead.
      const plain = graphOffline
        ? excerpt(collapseWs(typeof r.description === 'string' ? r.description : ''), DESCRIPTION_EXCERPT)
        : extractReleasePreview(r, DESCRIPTION_EXCERPT);
      releaseItems.push({
        kind: 'release',
        title,
        url,
        publishedDate,
        updatedDate: publishedDate,
        description: plain ? plain : sanitizeText(`${display} ${r.tag_name}`),
        tags: [node.id, ...(track ? [track] : [])].map(sanitizeText),
      });
    }
  }

  // 2. Blog posts — live fetch (undefined = standalone CLI), injected input,
  //    or local committed-post fallback. CI fails fast on any blog outage so
  //    production never ships silently truncated cross-repo state.
  let blogItems: FeedItem[] = [];
  if (blogInput !== undefined && blogInput !== null) {
    // Injected (tests): normalize through the same sanitization as live posts.
    for (const post of blogInput) {
      if (!post || typeof post !== 'object') continue;
      const url = toAbsoluteHttpUrl(post.url, site.blogPath);
      const publishedDate = validIsoDate(post.publishedDate ?? post.date);
      if (!url || !publishedDate || typeof post.title !== 'string') continue;
      blogItems.push({
        kind: 'post',
        title: sanitizeText(post.title),
        url,
        publishedDate,
        updatedDate: validIsoDate(post.updatedDate) ?? publishedDate,
        description:
          excerpt(
            sanitizeText(
              (typeof post.description === 'string' ? post.description : '').replace(/\s+/g, ' ').trim(),
            ),
            DESCRIPTION_EXCERPT,
          ) || sanitizeText(post.title),
        tags: Array.isArray(post.tags) ? post.tags.map((t) => sanitizeText(String(t))) : [],
      });
    }
  } else {
    try {
      if (blogInput === null) throw new Error('no blog input provided');
      const blogFeed = (await fetchJson(`${site.blogPath}/activity.json`)) as BlogFeed;
      for (const post of blogFeed?.items ?? []) {
        if (!post?.url || !post?.title) continue;
        const publishedDate = validIsoDate(post.date_published) ?? validIsoDate(post.date_modified);
        if (!publishedDate) continue;
        const url = toAbsoluteHttpUrl(post.url, site.blogPath);
        if (!url) continue;
        const description = blogDescription(post);
        blogItems.push({
          kind: 'post',
          title: sanitizeText(String(post.title)),
          url,
          publishedDate,
          updatedDate: validIsoDate(post.date_modified) ?? publishedDate,
          description: description || sanitizeText(String(post.title)),
          tags: Array.isArray(post.tags) ? post.tags.map((t) => sanitizeText(String(t))) : [],
        });
      }
    } catch (err) {
      if (process.env.CI) {
        throw new Error(`blog feed fetch failed: ${(err as Error).message}`, { cause: err });
      }
      const committed = readCommittedPosts(site.blogPath);
      if (committed.length > 0) {
        blogItems = committed;
        console.warn(`[feeds] blog fetch failed (${(err as Error).message}); reusing ${committed.length} committed posts.`);
      } else {
        console.warn(`[feeds] blog fetch failed (${(err as Error).message}); releases-only.`);
      }
    }
  }

  const items = mergeFeedItems(releaseItems, blogItems);

  // Deterministic feed timestamp: newest item update. graph.generated_at
  // is only a fallback for an empty timeline — it advances nightly even
  // with zero content changes, so it must never seed the reduction.
  // Content timestamp (nullable): newest item update, or null on an empty
  // timeline. Unlike feedDate below, this never falls back to
  // graph.generated_at (nightly churn) or FALLBACK_EPOCH (fabricated) —
  // sitemap <lastmod> must stay content-driven or be omitted.
  const contentDate =
    items.length > 0
      ? items.reduce(
          (max, it) => (Date.parse(it.updatedDate) > Date.parse(max) ? it.updatedDate : max),
          items[0].updatedDate,
        )
      : null;
  const feedDate = contentDate ?? validIsoDate(graph.generated_at) ?? FALLBACK_EPOCH;
  const feedTitle = `${site.name} — Releases & Notes`;
  const feedDesc =
    `GitHub releases across the ${site.name} portfolio (portfolio-graph.json)` +
    ' merged with long-form notes from the blog.';

  // --- RSS 2.0 (descriptions XML-escaped; no CDATA sections) ---
  const rssItems = items
    .map(
      (it) => `    <item>
      <title>${escapeXml(it.title)}</title>
      <link>${escapeXml(it.url)}</link>
      <guid isPermaLink="true">${escapeXml(it.url)}</guid>
      <pubDate>${escapeXml(new Date(it.publishedDate).toUTCString())}</pubDate>
${categoriesXml('rss', [it.kind, ...it.tags])}
      <description>${escapeXml(it.description)}</description>
    </item>`,
    )
    .join('\n');
  const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(feedTitle)}</title>
    <link>${escapeXml(`${feedUrlBase}/`)}</link>
    <description>${escapeXml(feedDesc)}</description>
    <language>en</language>
    <lastBuildDate>${escapeXml(new Date(feedDate).toUTCString())}</lastBuildDate>
    <atom:link rel="self" href="${escapeXml(`${feedUrlBase}/releases.xml`)}" type="application/rss+xml" />
${rssItems}
  </channel>
</rss>
`;

  // --- Atom 1.0 (RFC 4287: feed-level author; typed links) ---
  const atomItems = items
    .map(
      (it) => `  <entry>
    <title>${escapeXml(it.title)}</title>
    <link rel="alternate" type="text/html" href="${escapeXml(it.url)}" />
    <id>${escapeXml(it.url)}</id>
    <updated>${escapeXml(new Date(it.updatedDate).toISOString())}</updated>
${categoriesXml('atom', [it.kind, ...it.tags])}
    <summary>${escapeXml(it.description)}</summary>
  </entry>`,
    )
    .join('\n');
  const atom = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>${escapeXml(feedTitle)}</title>
  <link rel="alternate" type="text/html" href="${escapeXml(`${feedUrlBase}/`)}" />
  <link rel="self" type="application/atom+xml" href="${escapeXml(`${feedUrlBase}/releases.atom`)}" />
  <id>${escapeXml(`${feedUrlBase}/releases.atom`)}</id>
  <updated>${escapeXml(new Date(feedDate).toISOString())}</updated>
  <author>
    <name>${escapeXml(site.author)}</name>
    <uri>${escapeXml(feedUrlBase)}</uri>
    <email>${escapeXml(site.contactEmail)}</email>
  </author>
  <subtitle>${escapeXml(feedDesc)}</subtitle>
${atomItems}
</feed>
`;

  // --- JSON Feed 1.1 ---
  const jsonFeed = {
    version: 'https://jsonfeed.org/version/1.1',
    title: feedTitle,
    home_page_url: `${feedUrlBase}/`,
    feed_url: `${feedUrlBase}/releases.json`,
    description: feedDesc,
    language: 'en',
    authors: [{ name: site.author, url: feedUrlBase }],
    items: items.map((it) => ({
      id: it.url,
      url: it.url,
      title: it.title,
      content_text: it.description,
      date_published: new Date(it.publishedDate).toISOString(),
      ...(it.updatedDate !== it.publishedDate
        ? { date_modified: new Date(it.updatedDate).toISOString() }
        : {}),
      tags: [...new Set([it.kind, ...it.tags])],
    })),
  };

  writeFileSync(RSS_PATH, rss);
  writeFileSync(ATOM_PATH, atom);
  writeFileSync(JSON_PATH, JSON.stringify(jsonFeed, null, 2) + '\n');
  console.log(
    `[feeds] wrote releases.xml/atom/json (${items.length} items: ${releaseItems.length} releases, ${blogItems.length} posts${graphOffline ? ', graph snapshot fallback' : ''})`,
  );
  return { items: items.length, releases: releaseItems.length, posts: blogItems.length, feedDate, contentDate };
}

// CLI entry: `node scripts/generate-feeds.ts`. No-op when imported.
if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  generateFeeds().catch((err: unknown) => {
    console.error(`[feeds] ${(err as Error).message}`);
    process.exit(1);
  });
}
