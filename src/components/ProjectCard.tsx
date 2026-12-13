import type { Project } from '../types/Project';
import { LinkOut } from './LinkOut';
import { graphMetaForRepo, formatShortDate } from '../utils/graphMeta';

interface ProjectCardProps {
  project: Project;
}

export function ProjectCard({ project }: ProjectCardProps) {
  const meta = graphMetaForRepo(project.repoUrl);
  // Graph languages are authoritative (breakdown bytes, hottest first,
  // max 3); fall back to the curated list when the graph has nothing.
  const tinyLanguages =
    meta && meta.languages.length > 0 ? meta.languages : project.languages;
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
        {project.technologies.length > 0 && (
          <p className="project-technologies">{project.technologies.join(', ')}</p>
        )}
        {project.crates && project.crates.length > 0 && (
          <p className="project-crates">
            {project.crates.map((crate) => (
              <span key={crate} className="project-crate">
                {crate}
              </span>
            ))}
          </p>
        )}
        {meta && (
          <p className="project-graph-meta">
            <span>★ {meta.stars}</span>
            {updated && <span> · Updated {updated}</span>}
            {releaseLabel && <span> · {releaseLabel}</span>}
          </p>
        )}
        {tinyLanguages.length > 0 && (
          <p className="project-languages">{tinyLanguages.join(' · ')}</p>
        )}
      </div>
    </LinkOut>
  );
}
