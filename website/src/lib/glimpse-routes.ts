/** A separate Expo document: never wrap it in Rearvy auth, CSS, or layouts. */
export function getGlimpseRewrites(origin?: string) {
  if (origin) {
    const url = new URL(origin);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('GLIMS_WEB_ORIGIN must be an HTTPS origin without a path or credentials');
    }
    return {
      beforeFiles: [
        { source: '/glims', destination: `${url.origin}/` },
        { source: '/glims/:path*', destination: `${url.origin}/:path*` },
      ],
      fallback: [],
    };
  }
  return {
    beforeFiles: [
      { source: '/glims', destination: '/glims/index.html' },
    ],
    // Static resources are resolved first; only document requests use SPA fallback.
    fallback: [{
      source: '/glims/:path((?!_expo/|assets/|.*\\.[^/]+$).*)',
      destination: '/glims/index.html',
    }],
  };
}
