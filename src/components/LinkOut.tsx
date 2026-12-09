import type { AnchorHTMLAttributes, PropsWithChildren } from 'react';
import { buildExternalLinkAttrs } from '../utils/linking';

interface LinkOutProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'rel' | 'target'> {
  /** Whether to retain the referrer header for analytics/SEO association. */
  allowReferrer: boolean;
  /** Defaults to true for external links; set false if you want same-tab navigation. */
  newTab?: boolean;
  /** Adds `me` to rel for identity links (IndieWeb verification). */
  relMe?: boolean;
}

export function LinkOut({ allowReferrer, newTab = true, relMe = false, children, ...rest }: PropsWithChildren<LinkOutProps>) {
  const externalAttrs = buildExternalLinkAttrs({ allowReferrer, newTab, relMe });

  return (
    <a {...externalAttrs} {...rest}>
      {children}
    </a>
  );
}
