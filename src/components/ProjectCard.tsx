import type { Project } from '../types/Project';
import { LinkOut } from './LinkOut';
import { graphMetaForRepo, formatShortDate } from '../utils/graphMeta';

interface ProjectCardProps {
  project: Project;
}

export function ProjectCard({ project }: ProjectCardProps) {
  const stack = Array.from(new Set([...project.languages, ...project.technologies]));
  const meta = graphMetaForRepo(project.repoUrl);
  const updated = formatShortDate(meta?.pushedAt ?? null);
  const releases = meta?.releases ?? [];
  // Multi-product repos (e.g. lab-qemu-portable ships qemu + drivers +
  // wimlib tracks) show latest per track; single-track repos show one tag.
  const releaseLabel = releases
    .map((r) => {
      const date = formatShortDate(r.publishedAt);
      return date ? `${r.tag} (${date})` : r.tag;
    })
    .join(' · ');

  return (
    <LinkOut
      href={project.repoUrl}
      className="project-card project-card--linked"
      allowReferrer={true}
    >
      <div className="project-card-body">
        <h3 className="project-name">{project.name}</h3>
        <p className="project-description">{project.description}</p>
        {stack.length > 0 && (
          <p className="project-technologies">{stack.join(', ')}</p>
        )}
        {meta && (
          <p className="project-graph-meta">
            <span>★ {meta.stars}</span>
            {updated && <span> · Updated {updated}</span>}
            {releaseLabel && <span> · {releaseLabel}</span>}
          </p>
        )}
      </div>
    </LinkOut>
  );
}
