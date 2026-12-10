import { projects } from '../projects';
import { LinkOut } from './LinkOut';
import { githubPersonalUrl } from '../config/appConfig';
import { FeedMark } from './icons/BrandIcons';
import { graphProjects, graphGeneratedAt, repoIdForUrl, formatShortDate, formatPollDateTime, markdownToPlainText, truncateText, FULL_RELEASE_NOTES_CAP, type GraphReleaseMeta } from '../utils/graphMeta';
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
    <section id="latest-releases" className="releases-section" aria-label="Latest releases">
      <div className="releases-header">
        <h2 className="releases-title">Latest releases</h2>
        {polledAt && graphGeneratedAt && (
          <p className="releases-poll-meta">
            Last polled:{' '}
            <time dateTime={graphGeneratedAt} title={graphGeneratedAt}>
              {polledAt}
            </time>
          </p>
        )}
      </div>
      <p className="releases-subtitle">
        <em>
          Many projects don&apos;t carry binary releases, and they can be found
          via: <LinkOut href={repositoriesUrl} allowReferrer={true}>{repositoriesUrl}</LinkOut>
        </em>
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
                const description =
                  typeof release.description === 'string' && release.description.trim()
                    ? release.description.trim()
                    : null;
                // Single-pass parse: plain text once, then derive both the
                // visible excerpt and the capped <details> body from it.
                const rawFull = description ? markdownToPlainText(description) : null;
                const excerpt = rawFull ? truncateText(rawFull, 220) : null;
                // Crawler-visible full text: plain-text body capped so a huge
                // upstream changelog can't bloat SSR HTML (LCP). Shown via
                // native <details> — no JS needed, keyboard-accessible, and
                // present in the DOM for search engines (unlike title="").
                const fullText = rawFull ? truncateText(rawFull, FULL_RELEASE_NOTES_CAP) : null;
                const wasCapped = Boolean(rawFull && rawFull.length > FULL_RELEASE_NOTES_CAP);
                const hasMore = Boolean(rawFull && excerpt && rawFull !== excerpt);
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
                        <span className="release-description">
                          {excerpt}
                        </span>
                      )}
                      {hasMore && fullText && (
                        <details className="release-more">
                          <summary
                            className="release-more-summary"
                            aria-label={`Show full release notes for ${name} ${label}`}
                          >
                            Show full notes
                          </summary>
                          <p className="release-full">{fullText}</p>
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
