import Link from 'next/link';
import type { ComponentProps } from 'react';

/** Glims owns its document/router; crossing into it requires a full navigation. */
export function ProductLink(props: ComponentProps<typeof Link>) {
  if (typeof props.href === 'string' && /^\/(?:glims|glimpse)(?:[/?#]|$)/.test(props.href)) {
    const { href, prefetch: _prefetch, replace: _replace, scroll: _scroll, onNavigate: _onNavigate, ...anchor } = props;
    return <a {...anchor} href={href} />;
  }
  return <Link {...props} />;
}
