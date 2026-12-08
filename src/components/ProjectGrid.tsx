import { projects } from '../projects';
import { ProjectCard } from './ProjectCard';
import { graphSnapshot } from '../data/graphSnapshot';
import type { Project } from '../types/Project';
import './ProjectGrid.css';

function formatSnapshotDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function ProjectGrid() {
  const groupedProjects = projects.reduce<Map<string, Project[]>>((map, project) => {
    if (!map.has(project.category)) {
      map.set(project.category, []);
    }
    map.get(project.category)!.push(project);
    return map;
  }, new Map());

  return (
    <div className="project-grid-container">
      <h2 className="projects-title">
        <span>Projects</span>
      </h2>
      <p className="projects-subtitle">
        A selection of open-source systems, tools, and experiments.
        <br />
        Most of these projects are early stage and actively developed.
        {formatSnapshotDate(graphSnapshot.generatedAt) && (
          <>
            <br />
            Activity snapshot: {formatSnapshotDate(graphSnapshot.generatedAt)} (schema v
            {graphSnapshot.schemaVersion}).
          </>
        )}
      </p>
      <div className="project-categories">
        {Array.from(groupedProjects.entries()).map(([category, categoryProjects]) => (
          <section key={category} className="project-category">
            <h3 className="project-category-title">{category}</h3>
            <div className="project-grid">
              {categoryProjects.map((project) => (
                <ProjectCard key={project.name} project={project} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
