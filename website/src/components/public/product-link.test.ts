import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { ProductLink } from './product-link';

test('entering Glims loads its own document rather than using the Next router', () => {
  const link = ProductLink({ href: '/glims', prefetch: true, children: 'Open Glims' });
  assert.equal(link.type, 'a');
  assert.equal(link.props.href, '/glims');
  assert.equal('prefetch' in link.props, false);
  assert.equal(ProductLink({ href: '/glims/reels', children: 'Reels' }).type, 'a');
  assert.equal(ProductLink({ href: '/glimpse/reels', children: 'Old Reels link' }).type, 'a');
  assert.notEqual(ProductLink({ href: '/ai', children: createElement('span', null, 'AI') }).type, 'a');
});
