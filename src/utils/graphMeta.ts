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

export function truncateText(value: string, maxLength = 180): string {
  if (value.length <= maxLength) return value;
  const truncated = value.slice(0, maxLength).trimEnd();
  return `${truncated.replace(/[\s.,;:-]*$/, '')}…`;
}
