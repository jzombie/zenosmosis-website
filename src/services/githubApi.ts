import { appConfig } from '../config/appConfig';

export type GitHubActivityType = 'push' | 'pull_request';

export interface GitHubActivityCommit {
  sha: string;
  message: string;
  url: string;
}

export interface GitHubActivityPullRequest {
  number: number;
  title: string;
  state: 'open' | 'closed';
  isMerged: boolean;
  url: string;
}

export interface GitHubActivityItem {
  id: string;
  type: GitHubActivityType;
  repo: string;
  summary: string;
  date: string;
  /** Raw ISO-8601 timestamp from the GitHub event (`created_at`).
   * Kept alongside the localized `date` display string so the feed can be
   * sorted chronologically — the events API does not guarantee that results
   * arrive in timestamp order. */
  createdAt: string;
  url: string;
  branch?: string;
  commits?: GitHubActivityCommit[];
  pullRequest?: GitHubActivityPullRequest;
}

export interface GitHubHighlight {
  label: string;
  value: string;
  subtitle?: string;
  href?: string;
}

export interface GitHubLanguageSlice {
  language: string;
  bytes: number;
}

export interface GitHubContributorStat {
  login: string;
  commits: number;
  avatarUrl: string;
  profileUrl: string;
}

interface GitHubResponseError extends Error {
  status?: number;
  endpoint?: string;
}

interface GitHubCommitPayload {
  sha?: string;
  message?: string;
}

interface GitHubRepoSummary {
  name?: string;
  fork?: boolean;
  stargazers_count?: number;
  languages_url?: string;
  contributors_url?: string;
  open_issues_count?: number;
  forks_count?: number;
}

export interface GitHubStats {
  user: {
    login: string;
    name: string;
    bio: string;
    public_repos: number;
    followers: number;
    following: number;
    public_gists: number;
  };
  highlights: GitHubHighlight[];
  languageDistribution: GitHubLanguageSlice[];
  topContributors: GitHubContributorStat[];
  recentActivity: GitHubActivityItem[];
}

function createResponseError(response: Response, endpoint: string) {
  const error = new Error(`GitHub request failed (${response.status}) for ${endpoint}`) as GitHubResponseError;
  error.status = response.status;
  error.endpoint = endpoint;
  return error;
}

export async function fetchGitHubStats(): Promise<GitHubStats> {
  try {
    const {
      personalUsername: githubPersonalUsername,
      recentActivityLimit,
      eventsPerPage,
      repoSampleSize,
    } = appConfig.github;
    // Fetch user info
    const userResponse = await fetch(`https://api.github.com/users/${githubPersonalUsername}`);
    if (!userResponse.ok) {
      throw createResponseError(userResponse, 'users');
    }
    const user = await userResponse.json();

    // Fetch recent events (commits, pushes, PRs, etc.)
    const eventsResponse = await fetch(
      `https://api.github.com/users/${githubPersonalUsername}/events?per_page=${eventsPerPage}`
    );
    const events = eventsResponse.ok ? await eventsResponse.json() : [];

    // Fetch repository summaries for aggregate stats
    const reposResponse = await fetch(
      `https://api.github.com/users/${githubPersonalUsername}/repos?per_page=100&sort=updated`
    );
    const repos = reposResponse.ok ? await reposResponse.json() : [];

    const formatTimestamp = (isoDate: string) => {
      const date = new Date(isoDate);
      const datePart = date.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
      const timePart = date.toLocaleTimeString(undefined, {
        hour: '2-digit',
        minute: '2-digit',
      });
      return `${datePart} • ${timePart}`;
    };

    const recentActivity: GitHubActivityItem[] = [];

    if (Array.isArray(events)) {
      // The events endpoint orders by event id, which does not always agree
      // with `created_at` (delayed ingestion / clock skew can interleave
      // timestamps). Collect every Push/PullRequest match first, then sort by
      // timestamp and slice — never trust API order and never stop at the
      // first `recentActivityLimit` matches, or the newest items can be
      // dropped while older ones are shown.
      const collectedActivity: GitHubActivityItem[] = [];
      const pendingPrHydrations: Array<{ item: GitHubActivityItem; prApiUrl: string }> = [];

      for (const event of events) {
        if (event.type === 'PushEvent') {
          const commits: GitHubActivityCommit[] = Array.isArray(event.payload?.commits)
            ? event.payload.commits.slice(0, 5).map((commit: GitHubCommitPayload) => {
                const rawMessage = typeof commit.message === 'string' ? commit.message : '';
                const cleanedMessage = rawMessage
                  .split('\n')[0]
                  .trim()
                  .replace(/\s+/g, ' ');

                return {
                  sha: commit.sha,
                  message: cleanedMessage || 'Commit',
                  url: `https://github.com/${event.repo.name}/commit/${commit.sha}`,
                } as GitHubActivityCommit;
              })
            : [];

          const commitCount = event.payload?.commits?.length ?? 0;
          const branch = (event.payload?.ref || '').replace('refs/heads/', '');
          const commitMessages = commits.map((commit) => commit.message).filter(Boolean);
          const remainingCommitCount = Math.max(commitCount - 1, 0);

          let summary = 'Commit activity';
          if (commitMessages.length > 0) {
            summary = commitMessages[0];
            if (remainingCommitCount > 0) {
              summary = `${summary} (+${remainingCommitCount} more)`;
            }
          } else if (commitCount > 0) {
            summary = `${commitCount} ${commitCount === 1 ? 'commit' : 'commits'}`;
            if (branch) {
              summary += ` on ${branch}`;
            }
          } else if (branch) {
            summary = `Updates on ${branch}`;
          }

          collectedActivity.push({
            id: event.id,
            type: 'push',
            repo: event.repo.name,
            summary,
            date: formatTimestamp(event.created_at),
            createdAt: typeof event.created_at === 'string' ? event.created_at : '',
            url: branch
              ? `https://github.com/${event.repo.name}/tree/${encodeURIComponent(branch)}`
              : `https://github.com/${event.repo.name}`,
            branch,
            commits,
          });
        }

        if (event.type === 'PullRequestEvent') {
          const pr = event.payload?.pull_request;
          if (!pr) continue;

          const repoName = typeof event.repo?.name === 'string' ? event.repo.name : '';
          const state: 'open' | 'closed' = pr.state === 'closed' ? 'closed' : 'open';
          const isMerged = Boolean(pr.merged_at);
          let pullRequestUrl = typeof pr.html_url === 'string' ? pr.html_url : undefined;

          if (!pullRequestUrl && repoName && typeof pr.number === 'number') {
            pullRequestUrl = `https://github.com/${repoName}/pull/${pr.number}`;
          }

          const resolvedPullRequestUrl = pullRequestUrl ?? `https://github.com/${repoName || githubPersonalUsername}`;
          const summaryState = isMerged ? 'merged' : state === 'open' ? 'open' : 'closed';

          const item: GitHubActivityItem = {
            id: event.id,
            type: 'pull_request',
            repo: repoName || event.repo.name,
            summary: `PR #${pr.number} ${summaryState}`,
            date: formatTimestamp(event.created_at),
            createdAt: typeof event.created_at === 'string' ? event.created_at : '',
            url: resolvedPullRequestUrl,
            pullRequest: {
              number: pr.number,
              title: pr.title,
              state,
              isMerged,
              url: resolvedPullRequestUrl,
            },
          };
          collectedActivity.push(item);

          if (typeof pr.url === 'string') {
            pendingPrHydrations.push({ item, prApiUrl: pr.url });
          }
        }
      }

      const toTime = (isoDate: string) => {
        const time = Date.parse(isoDate);
        return Number.isNaN(time) ? 0 : time;
      };
      collectedActivity.sort((a, b) => toTime(b.createdAt) - toTime(a.createdAt));
      const visibleActivity = collectedActivity.slice(0, recentActivityLimit);

      // Hydrate live PR state only for the items actually shown, in parallel.
      // Entries are grouped by `prApiUrl` so multiple lifecycle events for
      // the same PR (opened, closed, ...) share a single fetch — GitHub's
      // unauthenticated REST quota is only 60 req/hr. Each hydration mutates
      // its items in place, so sorted order is kept.
      const visibleItems = new Set(visibleActivity);
      const hydrationsByUrl = new Map<string, GitHubActivityItem[]>();
      for (const { item, prApiUrl } of pendingPrHydrations) {
        if (!visibleItems.has(item)) continue;
        const bucket = hydrationsByUrl.get(prApiUrl);
        if (bucket) {
          bucket.push(item);
        } else {
          hydrationsByUrl.set(prApiUrl, [item]);
        }
      }
      await Promise.all(
        Array.from(hydrationsByUrl.entries()).map(async ([prApiUrl, items]) => {
          try {
            const prResponse = await fetch(prApiUrl);
            if (!prResponse.ok) return;
            const prDetails = await prResponse.json();
            const state = prDetails?.state === 'closed' ? 'closed' : 'open';
            const isMerged = Boolean(prDetails?.merged_at);
            const htmlUrl = typeof prDetails?.html_url === 'string' ? prDetails.html_url : undefined;
            for (const item of items) {
              if (!item.pullRequest) continue;
              item.pullRequest.state = state;
              item.pullRequest.isMerged = isMerged;
              if (htmlUrl) {
                item.pullRequest.url = htmlUrl;
                item.url = htmlUrl;
              }
              const summaryState = isMerged ? 'merged' : state === 'open' ? 'open' : 'closed';
              item.summary = `PR #${item.pullRequest.number} ${summaryState}`;
            }
          } catch (prError) {
            console.warn(
              'Failed to hydrate PR details for event',
              items.map((item) => item.pullRequest?.number),
              prError
            );
          }
        })
      );

      recentActivity.push(...visibleActivity);
    }

    let totalStars = 0;
    let totalForks = 0;
    let totalOpenIssues = 0;
    let starredRepoCount = 0;

    const prioritizedRepos: GitHubRepoSummary[] = [];
    const languageTotals = new Map<string, number>();
    const contributorTotals = new Map<string, GitHubContributorStat>();

    if (Array.isArray(repos)) {
      const typedRepos = repos as GitHubRepoSummary[];
      const reposForPrioritization = typedRepos
        .filter((repo) => !repo?.fork)
        .sort(
          (a, b) => (b?.stargazers_count ?? 0) - (a?.stargazers_count ?? 0)
        );

      prioritizedRepos.push(...reposForPrioritization.slice(0, repoSampleSize));

      for (const repo of typedRepos) {
        const stars = repo?.stargazers_count ?? 0;
        const forks = repo?.forks_count ?? 0;
        const openIssues = repo?.open_issues_count ?? 0;

        totalStars += stars;
        totalForks += forks;
        totalOpenIssues += openIssues;
        if (stars > 0) starredRepoCount += 1;
      }

      await Promise.all(
        prioritizedRepos.map(async (repo) => {
          await Promise.all([
            (async () => {
              if (typeof repo?.languages_url !== 'string') return;
              try {
                const languagesResponse = await fetch(repo.languages_url);
                if (!languagesResponse.ok) return;
                const languagesData = await languagesResponse.json();
                for (const [language, bytes] of Object.entries(languagesData)) {
                  if (typeof language !== 'string' || typeof bytes !== 'number') continue;
                  languageTotals.set(language, (languageTotals.get(language) ?? 0) + bytes);
                }
              } catch (langError) {
                console.warn('Failed to load language data for repo', repo?.name, langError);
              }
            })(),
            (async () => {
              if (typeof repo?.contributors_url !== 'string') return;
              try {
                const contributorsResponse = await fetch(`${repo.contributors_url}?per_page=10`);
                if (!contributorsResponse.ok) return;
                const contributorsData = await contributorsResponse.json();
                if (!Array.isArray(contributorsData)) return;
                for (const contributor of contributorsData) {
                  const login = contributor?.login;
                  if (typeof login !== 'string' || login === githubPersonalUsername) continue;
                  const contributions = contributor?.contributions ?? 0;
                  const existing = contributorTotals.get(login) ?? {
                    login,
                    commits: 0,
                    avatarUrl: contributor?.avatar_url ?? '',
                    profileUrl: contributor?.html_url ?? `https://github.com/${login}`,
                  };
                  existing.commits += contributions;
                  if (!existing.avatarUrl && contributor?.avatar_url) {
                    existing.avatarUrl = contributor.avatar_url;
                  }
                  if (!existing.profileUrl && contributor?.html_url) {
                    existing.profileUrl = contributor.html_url;
                  }
                  contributorTotals.set(login, existing);
                }
              } catch (contribError) {
                console.warn('Failed to load contributor data for repo', repo?.name, contribError);
              }
            })(),
          ]);
        })
      );
    }

    const languageDistribution = Array.from(languageTotals.entries())
      .map(([language, bytes]) => ({ language, bytes }))
      .filter((slice) => slice.bytes > 0)
      .sort((a, b) => b.bytes - a.bytes);

    const totalLanguageBytes = languageDistribution.reduce((sum, slice) => sum + slice.bytes, 0);
    const topLanguage = languageDistribution[0];

    const topContributors = Array.from(contributorTotals.values())
      .filter((contributor) => contributor.commits > 0)
      .sort((a, b) => b.commits - a.commits)
      .slice(0, 6);

    const highlights: GitHubHighlight[] = [
      {
        label: 'Repositories',
        value: user.public_repos.toLocaleString(),
        href: `https://github.com/${githubPersonalUsername}?tab=repositories&type=source`,
        subtitle: 'Public projects',
      },
      {
        label: 'Total Stars',
        value: totalStars.toLocaleString(),
        href: `https://github.com/${githubPersonalUsername}?tab=repositories&type=source`,
        subtitle:
          starredRepoCount > 0
            ? `Across ${starredRepoCount.toLocaleString()} repos`
            : 'No stars yet',
      },
    ];

    if (topLanguage && totalLanguageBytes > 0) {
      const languagePercentage = Math.round((topLanguage.bytes / totalLanguageBytes) * 100);
      highlights.push({
        label: 'Top Language',
        value: topLanguage.language,
        href: `https://github.com/search?q=user%3A${githubPersonalUsername}+language%3A${encodeURIComponent(
          topLanguage.language
        )}&type=repositories`,
        subtitle: `${languagePercentage}% of sampled code`,
      });
    }

    if (user.public_gists > 0) {
      highlights.push({
        label: 'Public Gists',
        value: user.public_gists.toLocaleString(),
        href: `https://gist.github.com/${githubPersonalUsername}`,
        subtitle: 'Code snippets & notes',
      });
    }

    if (totalForks > 0) {
      highlights.push({
        label: 'Forks',
        value: totalForks.toLocaleString(),
        href: `https://github.com/${githubPersonalUsername}?tab=repositories&type=source`,
        subtitle: 'Total across repos',
      });
    }

    if (totalOpenIssues > 0) {
      highlights.push({
        label: 'Open Issues',
        value: totalOpenIssues.toLocaleString(),
        subtitle: 'Issues across public repos',
      });
    }

    return {
      user: {
        login: user.login,
        name: user.name,
        bio: user.bio,
        public_repos: user.public_repos,
        followers: user.followers,
        following: user.following,
        public_gists: user.public_gists,
      },
      highlights,
      languageDistribution,
      topContributors,
      recentActivity,
    };
  } catch (error) {
    console.error('Failed to fetch GitHub stats:', error);
    throw error;
  }
}
