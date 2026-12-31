import Link from 'next/link';
import type { ComponentProps } from 'react';

/** Use document navigation for standalone Glims and the static Firebase Labs page. */
export function ProductLink(props: ComponentProps<typeof Link>) {
  if (typeof props.href === 'string' && /^\/(?:glims|glimpse|labs)(?:[/?#]|$)/.test(props.href)) {
    const { href, prefetch: _prefetch, replace: _replace, scroll: _scroll, onNavigate: _onNavigate, ...anchor } = props;
    return <a {...anchor} href={href} />;
  }
  return <Link {...props} />;
}
