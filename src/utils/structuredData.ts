import { projects } from '../projects'
import { appConfig, cratesPersonalProfileUrl, devtoPersonalUrl, githubPersonalUrl } from '../config/appConfig'
import { getBaseUrl, toAbsoluteUrl } from './urlHelpers'
import { graphSnapshot, } from '../data/graphSnapshot'
import { graphProjects, repoIdForUrl, truncateText } from './graphMeta'
import type { GraphReleaseMeta } from './graphMeta'
import logoPath from '../assets/zenOSmosis-logo.svg'

/**
 * Plain-text summary for JSON-LD: precomputed `preview` first; fallback
 * strips our own build-time sanitized HTML (known allowlist, validated
 * hrefs, escaped text — tag-stripping is safe here, unlike parsing
 * markdown). Decodes the five entities the sanitizer emits.
 */
function releaseSummaryText(r: Pick<GraphReleaseMeta, 'preview' | 'fullHtml'>): string {
  if (typeof r.preview === 'string' && r.preview.trim()) return r.preview;
  if (typeof r.fullHtml === 'string' && r.fullHtml.trim()) {
    return r.fullHtml
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
  }
  return '';
}

export function generateStructuredData() {
  const { site, github } = appConfig
  const baseUrl = getBaseUrl()
  const logoUrl = toAbsoluteUrl(logoPath)
  const socialImageUrl = toAbsoluteUrl(site.socialImage)
  const authorId = `${baseUrl}/#person`
  const organizationId = `${baseUrl}/#organization`
  const websiteId = `${baseUrl}/#website`

  return {
    '@context': 'https://schema.org',
    '@graph': [
      // WebSite node
      {
        '@type': 'WebSite',
        '@id': websiteId,
        url: `${baseUrl}/`,
        name: site.name,
        description: site.description,
        publisher: { '@id': organizationId },
        author: { '@id': authorId },
        inLanguage: site.languages,
      },
      // WebPage node (main page)
      {
        '@type': 'WebPage',
        '@id': `${baseUrl}/#webpage`,
        url: `${baseUrl}/`,
        name: site.title,
        description: site.description,
        isPartOf: { '@id': websiteId },
        about: { '@id': organizationId },
        author: { '@id': authorId },
        ...(graphSnapshot.generatedAt ? { dateModified: graphSnapshot.generatedAt } : {}),
        primaryImageOfPage: {
          '@type': 'ImageObject',
          '@id': `${socialImageUrl}#image`,
          url: socialImageUrl,
          width: 1200,
          height: 630,
          caption: site.socialImageAlt,
        },
        inLanguage: site.languages,
      },
      // Organization node — mirrors blog llms.txt `Elsewhere`:
      // professional site + professional work (org GitHub) only.
      {
        '@type': 'Organization',
        '@id': organizationId,
        name: site.name,
        url: `${baseUrl}/`,
        description: site.organizationDescription,
        logo: {
          '@type': 'ImageObject',
          '@id': `${logoUrl}#logo`,
          url: logoUrl,
          caption: `${site.name} logo`,
        },
        image: {
          '@type': 'ImageObject',
          '@id': `${socialImageUrl}#image`,
          url: socialImageUrl,
          width: 1200,
          height: 630,
        },
        sameAs: [
          ...(github.organizationUsername
            ? [`https://github.com/${github.organizationUsername}`]
            : []),
        ],
        founder: { '@id': authorId },
        contactPoint: {
          '@type': 'ContactPoint',
          telephone: site.contactPhone,
          email: site.contactEmail,
          contactType: 'Customer Service',
          areaServed: site.areaServed,
          availableLanguage: site.languages,
        },
        foundingDate: site.foundingDate,
        areaServed: site.areaServed,
      },
      // Person node — mirrors blog llms.txt `Author: [jzombie](personal URL)`
      // url stays local (canonical on owned domain); externals live in sameAs only.
      {
        '@type': 'Person',
        '@id': authorId,
        name: site.author,
        url: `${baseUrl}/`,
        jobTitle: site.authorJobTitle,
        description: site.authorDescription,
        worksFor: { '@id': organizationId },
        image: {
          '@type': 'ImageObject',
          '@id': `https://github.com/${github.personalUsername}.png`,
          url: `https://github.com/${github.personalUsername}.png`,
        },
        sameAs: [
          githubPersonalUrl,
          cratesPersonalProfileUrl,
          devtoPersonalUrl,
        ],
        knowsAbout: Array.from(
          new Set(
            projects.flatMap((p) => [...p.languages, ...p.technologies])
          )
        ),
        knowsLanguage: site.languages,
      },
      // Blog node — mirrors blog llms.txt `Site:` + `Elsewhere` split:
      // blog is its own Site authored by the Person, published by the org,
      // not sameAs of either entity.
      {
        '@type': 'Blog',
        '@id': `${site.blogPath}/#blog`,
        url: `${site.blogPath}/`,
        name: 'zenOSmosis blog',
        author: { '@id': authorId },
        publisher: { '@id': organizationId },
        inLanguage: site.languages,
      },
      // SoftwareSourceCode nodes — mirrors blog `GitHub personal: personal projects`.
      // Repos live under jzombie/, so author/maintainer is the Person only.
      // Graph snapshot contributes freshness: stars, push date, releases.
      // Multi-track repos keep latest per track (qemu + drivers + wimlib);
      // schema.org takes the most recent overall as the version.
      ...projects.map((project) => {
        const keywords = Array.from(
          new Set([...project.languages, ...project.technologies])
        )
        const crateUrls = (project.crates ?? []).map(
          (crate) => `https://crates.io/crates/${crate}`
        )
        const meta = graphProjects[repoIdForUrl(project.repoUrl)] ?? null
        const primary = meta?.releases?.[0] ?? null
        // Concise JSON-LD summaries: the full capped notes already live in
        // the SSR <body> <details> DOM for crawlers, so <head> JSON-LD stays
        // lean (<=500 chars per Article) to avoid delaying <body> parsing
        // and LCP. Canonical release URLs remain the source of truth.
        const JSONLD_ARTICLE_BODY_CAP = 500
        const releaseArticles = (meta?.releases ?? [])
          .slice(0, 4)
          .flatMap((r) => {
            // Preview first: clean upstream changelog when the graph
            // carries it, else the release-body excerpt — parity with
            // feeds, llms-full, and the UI. Collapse to single-line for
            // the JSON string value.
            const summary = releaseSummaryText(r);
            if (!summary) return [];
            const flat = summary.replace(/\s+/g, ' ').trim();
            if (!flat) return [];
            return [
              {
                '@type': 'Article' as const,
                headline:
                  r.name && r.name !== r.tag
                    ? `${project.name} ${r.tag} — ${r.name}`
                    : `${project.name} ${r.tag}`,
                ...(r.url ? { url: r.url } : {}),
                ...(r.publishedAt ? { datePublished: r.publishedAt } : {}),
                author: { '@id': authorId },
                articleBody: truncateText(flat, JSONLD_ARTICLE_BODY_CAP),
              },
            ];
          })
          .filter((a) => a.articleBody.length > 0)

        return {
          '@type': 'SoftwareSourceCode',
          '@id': `${baseUrl}/#software-${project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          name: project.name,
          description: project.description,
          url: project.repoUrl,
          codeRepository: project.repoUrl,
          ...(crateUrls.length > 0 ? { sameAs: crateUrls } : {}),
          ...(project.languages.length > 0
            ? { programmingLanguage: project.languages }
            : {}),
          ...(keywords.length > 0 ? { keywords } : {}),
          ...(meta && meta.stars > 0
            ? {
                interactionStatistic: {
                  '@type': 'InteractionCounter',
                  interactionType: 'https://schema.org/WatchAction',
                  userInteractionCount: meta.stars,
                },
              }
            : {}),
          ...(meta?.pushedAt ? { dateModified: meta.pushedAt } : {}),
          ...(primary?.tag ? { softwareVersion: primary.tag } : {}),
          ...(primary?.url ? { releaseNotes: primary.url } : {}),
          ...(releaseArticles.length > 0
            ? {
                subjectOf:
                  releaseArticles.length === 1 ? releaseArticles[0] : releaseArticles,
              }
            : {}),
          author: { '@id': authorId },
          maintainer: { '@id': authorId },
          isPartOf: { '@id': websiteId },
          inLanguage: site.languages,
        }
      }),
    ],
  }
}
