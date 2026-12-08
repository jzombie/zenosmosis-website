import { graphSnapshot } from '../data/graphSnapshot';

export interface GraphReleaseMeta {
  tag: string;
  name: string;
  publishedAt: string | null;
  url: string | null;
  track: string;
}

export type GraphProjectMeta = {
  stars: number;
  pushedAt: string | null;
  releasesTotal: number;
  releases: GraphReleaseMeta[];
};

export function repoIdForUrl(repoUrl: string): string {
  return repoUrl.replace(/^https:\/\/github\.com\//, '');
}

export function graphMetaForRepo(repoUrl: string): GraphProjectMeta | null {
  const id = repoIdForUrl(repoUrl);
  return (graphSnapshot.projects as unknown as Record<string, GraphProjectMeta>)[id] ?? null;
}

export function formatShortDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
