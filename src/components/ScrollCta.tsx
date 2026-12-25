import type { AnchorHTMLAttributes, MouseEvent, PropsWithChildren } from 'react';
import { scrollToHighlightedSection } from '../utils/linking';

interface ScrollCtaProps
  extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'onClick'> {
  /** id of the section to scroll to. */
  targetId: string;
  /**
   * Whether to apply the temporary highlight after scrolling. Defaults to
   * true (footer-column targets); set false for full-page sections such
   * as #projects, where a highlight outline does not apply.
   */
  highlight?: boolean;
  /** Fallback href used when the target section is missing. Defaults to mailto:. */
  fallbackHref?: string;
}

/**
 * Reusable in-page CTA that smooth-scrolls to a section, optionally applying
 * the shared highlight treatment (red outline + arrow, footer columns).
 * Used by hero buttons like Contact and Explore so the scroll/highlight
 * behavior lives in one component.
 */
export function ScrollCta({
  targetId,
  highlight = true,
  fallbackHref,
  children,
  ...rest
}: PropsWithChildren<ScrollCtaProps>) {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    const found = scrollToHighlightedSection(targetId, highlight ? undefined : null);
    if (!found && fallbackHref) {
      window.location.href = fallbackHref;
    }
  };

  return (
    <a href={`#${targetId}`} onClick={handleClick} {...rest}>
      {children}
    </a>
  );
}
