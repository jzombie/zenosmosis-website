import { graphSnapshot } from '../data/graphSnapshot';

export interface GraphReleaseMeta {
  tag: string;
  name: string;
  publishedAt: string | null;
  url: string | null;
  track: string;
  description: string | null;
}

export interface GraphProjectMeta {
  stars: number;
  pushedAt: string | null;
  releasesTotal: number;
  releases: GraphReleaseMeta[];
  description: string | null;
  /** Hottest-first display languages (top breakdown bytes, max 3). */
  languages: string[];
}

/**
 * Snapshot with widened types. The generated file is `as const`, so its
 * inferred literals (e.g. `description: null` today) would otherwise poison
 * `typeof` narrowing the moment the graph starts carrying real values.
 */
export const graphProjects = graphSnapshot.projects as unknown as Record<
  string,
  GraphProjectMeta
>;

/** ISO timestamp of when the portfolio graph was last polled/generated. */
export const graphGeneratedAt: string | null =
  typeof graphSnapshot.generatedAt === 'string' ? graphSnapshot.generatedAt : null;

export function repoIdForUrl(repoUrl: string): string {
  return repoUrl.replace(/^https:\/\/github\.com\//, '');
}

export function graphMetaForRepo(repoUrl: string): GraphProjectMeta | null {
  const id = repoIdForUrl(repoUrl);
  return graphProjects[id] ?? null;
}

export function formatShortDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

/**
 * Full UTC date-time for "last polled" metadata, e.g. "Dec 9, 2026, 19:31 UTC".
 * UTC is used deliberately so the poll time reads the same in every timezone.
 */
const UTC_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export function formatPollDateTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const month = UTC_MONTHS[d.getUTCMonth()];
  const day = d.getUTCDate();
  const year = d.getUTCFullYear();
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${month} ${day}, ${year}, ${hh}:${mm} UTC`;
}

export function truncateText(value: string, maxLength = 180): string {
  if (value.length <= maxLength) return value;
  const truncated = value.slice(0, maxLength).trimEnd();
  return `${truncated.replace(/[\s.,;:-]*$/, '')}…`;
}

/**
 * Release bodies are markdown (headers, bullets, code spans). Render a
 * plain-text excerpt: drop header lines, unwrap bullets/quotes, keep link
 * text, then collapse and truncate. Full plain text (no cap) is for tooltips.
 */
export function markdownToPlainText(markdown: string): string {
  return markdown
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
    .map((line) =>
      line
        .replace(/^\s*(>\s*|[-*+]\s+|\d+\.\s+)/, '')
        .replace(/`([^`]*)`/g, '$1')
        .replace(/\[(.*?)\]\(.*?\)/g, '$1')
        .replace(/(\*\*|__|\*|~~)/g, ''),
    )
    .join(' ')
    .replace(/\s+/g, ' ')
    .replace(/\s-{3,}\s/g, ' — ')
    .trim();
}

export function markdownExcerpt(markdown: string, maxLength = 220): string {
  return truncateText(markdownToPlainText(markdown), maxLength);
}

/**
 * Cap for crawler-visible full release text (UI <details> + JSON-LD
 * articleBody). Upstream bodies (e.g. QEMU changelog) can run many KB;
 * beyond this we cut and link out to the canonical GitHub release so
 * SSR HTML stays lean (LCP) and we don't try to outrank upstream.
 */
export const FULL_RELEASE_NOTES_CAP = 4000;
