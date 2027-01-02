/**
 * Keep Next.js' `server-only` boundary active in application builds while
 * allowing Node's unit-test runner to import server modules directly.
 *
 * `tsx` transpiles the test graph through CommonJS on supported Node versions,
 * so the test preload must intercept CommonJS resolution. Only the marker
 * package is replaced; all actual server code and dependencies still execute.
 */
const Module = require("node:module");

process.env.NODE_ENV = process.env.NODE_ENV || "test";
process.env.NEXT_PUBLIC_FIREBASE_API_KEY ||= "demo-rearvy-unit-tests";

function createCssProxy() {
  const proxy = new Proxy(
    {},
    {
      get: (target, prop) => {
        if (prop === "default" || prop === "__esModule") {
          return target[prop] ?? proxy;
        }
        return typeof prop === "string" ? prop : undefined;
      },
    }
  );
  proxy.default = proxy;
  proxy.__esModule = true;
  return proxy;
}

require.extensions[".css"] = function (module) {
  module.exports = createCssProxy();
};

const originalLoad = Module._load;

Module._load = function rearvyTestLoad(request, parent, isMain) {
  if (request === "server-only") {
    return Object.freeze({});
  }

  if (typeof request === "string" && request.endsWith(".css")) {
    return createCssProxy();
  }

  return originalLoad.call(this, request, parent, isMain);
};
