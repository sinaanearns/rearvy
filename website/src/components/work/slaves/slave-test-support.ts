import { createRequire } from "node:module";

import { withDom } from "@/app/dictation-overlay/notch/notch-test-support";

export { withDom };

const require = createRequire(import.meta.url);

/** The real roster rail, loaded for a DOM test (its imports need no stubs). */
export function loadSlaveRail() {
  return require("./slave-roster-rail") as typeof import("./slave-roster-rail");
}
