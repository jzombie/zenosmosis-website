import { projects } from '../projects';
import { LinkOut } from './LinkOut';
import { githubPersonalUrl } from '../config/appConfig';
import { FeedMark } from './icons/BrandIcons';
import { graphProjects, graphGeneratedAt, repoIdForUrl, formatShortDate, formatPollDateTime, type GraphReleaseMeta } from '../utils/graphMeta';
import './LatestReleases.css';

const MAX_GROUPS = 8;

const projectsByRepoId = new Map(projects.map((p) => [repoIdForUrl(p.repoUrl), p]));

function displayName(repoId: string): string {
  const match = projectsByRepoId.get(repoId);
  return match?.name ?? repoId.replace(/^[^/]+\//, '');
}

export function LatestReleases() {
  const repositoriesUrl = `${githubPersonalUrl}?tab=repositories`;
  const groups = Object.entries(graphProjects)
    .map(([repoId, meta]) => ({
      repoId,
      // Graph description is authoritative (live repo-about); fall back to
      // the curated hub copy so each release group carries a project line.
      description:
        typeof meta.description === 'string' && meta.description.trim()
          ? meta.description.trim()
          : projectsByRepoId.get(repoId)?.description ?? null,
      releases: meta.releases.filter(
        (r): r is GraphReleaseMeta & { publishedAt: string } =>
          typeof r.publishedAt === 'string',
      ),
    }))
    .filter((group) => group.releases.length > 0)
    .sort((a, b) =>
      (b.releases[0]?.publishedAt ?? '').localeCompare(a.releases[0]?.publishedAt ?? ''),
    )
    .slice(0, MAX_GROUPS);

  if (groups.length === 0) return null;

  const polledAt = formatPollDateTime(graphGeneratedAt);

  return (
    <section id="latest-releases" className="releases-section" aria-labelledby="latest-releases-heading">
      <div className="releases-header">
        <h2 id="latest-releases-heading" className="section-title">Latest binary releases</h2>
        {polledAt && graphGeneratedAt && (
          <p className="releases-poll-meta">
            Last polled:{' '}
            <time dateTime={graphGeneratedAt} title={graphGeneratedAt}>
              {polledAt}
            </time>
          </p>
        )}
      </div>
      <p className="section-subtitle">
        Many projects don&apos;t carry binary releases, and they can be found
        via: <br /><LinkOut href={repositoriesUrl} allowReferrer={true}>{repositoriesUrl}</LinkOut>
      </p>
      <ul className="release-groups">
        {groups.map((group) => {
          const name = displayName(group.repoId);
          return (
          <li key={group.repoId} className="release-group">
            <div className="release-group-header">
              <LinkOut
                href={`https://github.com/${group.repoId}`}
                allowReferrer={true}
                className="release-group-name"
              >
                {name}
              </LinkOut>
              <span className="release-group-feeds">
                <LinkOut
                  href={`https://github.com/${group.repoId}/releases`}
                  allowReferrer={true}
                  className="release-group-feed-link"
                  aria-label={`All ${name} releases on GitHub`}
                >
                  all releases
                </LinkOut>
                <span className="release-group-feed-separator" aria-hidden="true">·</span>
                <LinkOut
                  href={`https://github.com/${group.repoId}/releases.atom`}
                  allowReferrer={true}
                  className="release-group-feed-link"
                  aria-label={`${name} releases Atom feed`}
                >
                  <FeedMark className="release-group-feed-icon" aria-hidden="true" />
                  atom
                </LinkOut>
              </span>
            </div>
            {group.description && (
              <p className="release-project-description">{group.description}</p>
            )}
            <ul className="release-tracks">
              {group.releases.map((release) => {
                const date = formatShortDate(release.publishedAt);
                // Tags usually embed the track already (qemu-v11.1.4);
                // only prefix when the tag doesn't start with it.
                const label =
                  release.track && !release.tag.startsWith(release.track)
                    ? `${release.track}: ${release.tag}`
                    : release.tag;
                // Snapshot fields are build-time output (real markdown
                // pipeline): `preview` is plain text (built from the
                // classified changelog section when present), `fullHtml` is
                // sanitized HTML of the whole notes. Render verbatim.
                const excerpt =
                  typeof release.preview === 'string' && release.preview.length > 0
                    ? release.preview
                    : null;
                const fullHtml =
                  typeof release.fullHtml === 'string' && release.fullHtml.length > 0
                    ? release.fullHtml
                    : null;
                const wasCapped = release.wasCapped === true;
                const hasMore = release.hasMore === true && fullHtml !== null;
                const heading = (
                  <span className="release-track-row">
                    <span className="release-bracket" aria-hidden="true">
                      └─
                    </span>
                    <span className="release-tag">{label}</span>
                    {date && <span className="release-date">{date}</span>}
                  </span>
                );
                return (
                  <li key={`${group.repoId}@${release.tag}`} className="release-track">
                    <div className="release-track-link">
                      {release.url ? (
                        <LinkOut
                          href={release.url}
                          allowReferrer={true}
                          className="release-track-heading-link"
                        >
                          {heading}
                        </LinkOut>
                      ) : (
                        heading
                      )}
                      {excerpt && (
                        <div className="release-description">
                          {excerpt}
                        </div>
                      )}
                      {hasMore && fullHtml && (
                        <details className="release-more">
                          <summary
                            className="release-more-summary"
                            aria-label={`Show full release notes for ${name} ${label}`}
                          >
                            Show full notes
                          </summary>
                          <div
                            className="release-full"
                            dangerouslySetInnerHTML={{ __html: fullHtml }}
                          />
                          {release.url && (
                            <LinkOut
                              href={release.url}
                              allowReferrer={true}
                              className="release-more-link"
                              aria-label={`Read full release notes for ${name} ${label} on GitHub`}
                            >
                              {wasCapped
                                ? 'Continued on GitHub — read full notes'
                                : 'Read full notes on GitHub'}
                            </LinkOut>
                          )}
                        </details>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </li>
          );
        })}
      </ul>
    </section>
  );
}
