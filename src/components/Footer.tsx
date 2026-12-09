import { appConfig, cratesPersonalUrl, devtoPersonalUrl, githubOrganizationUrl, githubPersonalUrl } from '../config/appConfig';
import { graphSnapshot } from '../data/graphSnapshot';
import logoUrl from '../assets/zenOSmosis-logo.svg';
import { GitHubMark, CratesMark, DevToMark } from './icons/BrandIcons';
import { LinkOut } from './LinkOut';
import './Footer.css';

const year = new Date().getFullYear();

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function formatPubDateTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const month = MONTHS[d.getUTCMonth()];
  const day = d.getUTCDate();
  const yyyy = d.getUTCFullYear();
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${month} ${day}, ${yyyy}, ${hh}:${mm} UTC`;
}

export function SiteFooter() {
  const { site } = appConfig;
  const blogUrl = site.blogPath.startsWith('http')
    ? site.blogPath
    : `${site.baseUrl.replace(/\/$/, '')}/${site.blogPath.replace(/^\//, '')}`;
  const phoneHref = `tel:${site.contactPhone.replace(/[^\d+]/g, '')}`;

  const graphIso = graphSnapshot.generatedAt;
  const graphPubDate = formatPubDateTime(graphIso);
  const siteIso: string = __SITE_BUILT_AT__;
  const sitePubDate = formatPubDateTime(siteIso);

  return (
    <footer className="site-footer" id="contact-footer">
      <div className="footer-inner">
        <div className="footer-brand">
          <img src={logoUrl} alt={site.name} className="footer-logo" />
          <h2 className="footer-headline">Software for curious minds.</h2>
          <p className="footer-description">
            Thoughtful engineering, open toolmaking, and generous documentation for the insanely curious.
          </p>
        </div>

        <div className="footer-columns">
          <div id="explore-columns" className="footer-explore-group footer-highlightable">
            <div className="footer-column">
              <h4>Explore</h4>
              <LinkOut className="footer-link" href={blogUrl} allowReferrer={true}>
                Blog
              </LinkOut>
            </div>

            <div className="footer-column">
              <h4>Profiles</h4>
              <LinkOut className="footer-link" href={githubPersonalUrl} allowReferrer={false} relMe>
                <GitHubMark aria-hidden />
                GitHub · Research
              </LinkOut>
              <LinkOut className="footer-link" href={githubOrganizationUrl} allowReferrer={false}>
                <GitHubMark aria-hidden />
                GitHub · Studio
              </LinkOut>
              <LinkOut className="footer-link" href={cratesPersonalUrl} allowReferrer={false} relMe>
                <CratesMark aria-hidden />
                crates.io
              </LinkOut>
              <LinkOut className="footer-link" href={devtoPersonalUrl} allowReferrer={false} relMe>
                <DevToMark aria-hidden />
                dev.to
              </LinkOut>
            </div>
          </div>

          <div className="footer-column footer-highlightable" id="connect-column">
            <h4>Connect</h4>
            <a className="footer-link" href={`mailto:${site.contactEmail}`}>
              {site.contactEmail}
            </a>
            <a className="footer-link" href={phoneHref}>
              {site.contactPhone}
            </a>
          </div>
        </div>
      </div>

      <div className="footer-meta">
        <span>© {year} {site.name}. Built with curiosity and care.</span>
        <span className="footer-pubdates">
          {graphIso && graphPubDate && (
            <span className="footer-pubdate">
              graph pubdate:{' '}
              <time dateTime={graphIso} title={graphIso}>
                {graphPubDate}
              </time>
            </span>
          )}
          {sitePubDate && (
            <span className="footer-pubdate">
              site pubdate:{' '}
              <time dateTime={siteIso} title={siteIso}>
                {sitePubDate}
              </time>
            </span>
          )}
        </span>
      </div>
    </footer>
  );
}
