import { graphSnapshot } from '../data/graphSnapshot';

export interface GraphReleaseMeta {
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
