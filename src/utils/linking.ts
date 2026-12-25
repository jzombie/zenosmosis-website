import type { AnchorHTMLAttributes } from 'react';

interface LinkPreference {
  allowReferrer: boolean;
  newTab?: boolean;
  /** Adds `me` to rel for identity links (IndieWeb verification). */
  relMe?: boolean;
}

interface ExternalLinkAttributes {
  target?: AnchorHTMLAttributes<HTMLAnchorElement>['target'];
  rel: AnchorHTMLAttributes<HTMLAnchorElement>['rel'];
}

const noopener = 'noopener';
const noreferrer = 'noreferrer';

/**
 * Shared utility to build consistent link attributes so we never forget to declare
 * whether a link should preserve the referrer header. Keeps usage explicit per link.
 */
export function buildExternalLinkAttrs({ allowReferrer, newTab = true, relMe = false }: LinkPreference): ExternalLinkAttributes {
  const relParts = [...(relMe ? ['me'] : []), noopener];

  if (!allowReferrer) {
    relParts.push(noreferrer);
  }

  return {
    target: newTab ? '_blank' : undefined,
    rel: relParts.join(' '),
  };
}

/**
 * Helper used when triggering links through JS (e.g. list items acting like buttons)
 * to ensure referrer handling matches the declarative anchors we render elsewhere.
 */
export function openLink(url: string, { allowReferrer, newTab = true }: LinkPreference) {
  const target = newTab ? '_blank' : '_self';
  const features = allowReferrer ? noopener : `${noopener},${noreferrer}`;
  if (newTab) {
    window.open(url, target, features);
  } else {
    window.open(url, target);
  }
}

/**
 * Shared in-page scroll + optional temporary highlight used by hero CTAs
 * that jump to sections (e.g. Contact -> #connect-column with highlight,
 * Explore -> #projects scroll-only). `block: 'start'` respects the global
 * `scroll-padding-top` in index.css, so targets land below the fixed logo
 * bar. Pass `highlightClassName: null` for full-page sections where an
 * outline highlight does not apply. Returns false when the target is
 * missing so callers can fall back (e.g. mailto:).
 */
export function scrollToHighlightedSection(
  targetId: string,
  highlightClassName: string | null = 'highlight-connect',
): boolean {
  const target = document.getElementById(targetId);
  if (!target) {
    return false;
  }

  const prefersReducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  target.scrollIntoView({
    behavior: prefersReducedMotion ? 'auto' : 'smooth',
    block: 'start',
  });

  const highlight = highlightClassName;
  if (highlight) {
    window.setTimeout(() => {
      target.classList.add(highlight);

      const ignoreScrollUntil = Date.now() + 3000;

      const onScroll = () => {
        if (Date.now() < ignoreScrollUntil) {
          return;
        }
        target.classList.remove(highlight);
        window.removeEventListener('scroll', onScroll);
      };
      window.addEventListener('scroll', onScroll, { passive: true });
    }, 800);
  }

  return true;
}
