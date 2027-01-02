"use strict";

const fs = require("node:fs");

// Only used in the detached, single-job renderer. Keep status writes ordered
// while Windows readers or a scanner briefly hold a file open.
function publishFile(source, destination, rename = fs.renameSync) {
  for (let attempt = 0; ; attempt++) {
    try {
      return rename(source, destination);
    } catch (error) {
      if (attempt >= 6 || !["EPERM", "EACCES", "EBUSY"].includes(error.code)) {
        throw error;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 * 2 ** attempt);
    }
  }
}

module.exports = { publishFile };
