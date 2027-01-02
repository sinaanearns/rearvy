const path = require("node:path");
const root = path.resolve(__dirname, "..");
require("esbuild").buildSync({
  absWorkingDir: root,
  entryPoints: ["scripts/staffing-host.ts"],
  platform: "node",
  target: "node24",
  format: "cjs",
  bundle: true,
  packages: "external",
  // The entry point only runs in Node. Use the server export of the marker.
  alias: { "server-only": path.join(root, "node_modules/server-only/empty.js") },
  outfile: "scripts/generated/staffing-host.cjs",
});
