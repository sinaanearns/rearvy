const path = require("node:path");
require("esbuild").buildSync({
  entryPoints: [path.resolve(__dirname, "../src/lib/motion/render-entry.ts")],
  outfile: path.join(__dirname, "generated", "motion-renderer.js"),
  bundle: true,
  platform: "browser",
  target: "chrome120",
  minify: true,
  legalComments: "inline",
});
