import assert from "node:assert/strict";
import test from "node:test";
import { isFillerUtterance } from "./filler";

test("murmurs and acknowledgements are filler", () => {
  for (const filler of ["Mm.", "hmm", "Hmm, yeah.", "mm-hmm", "uh huh", "Okay.", "yeah okay", "um, uh", "hmm hmm hmm", "ah", "I see", "mhm", "Okay, right.", ""]) {
    assert.equal(isFillerUtterance(filler), true, filler);
  }
});

test("anything with a request in it is not filler", () => {
  for (const real of ["open Excel", "okay open Excel", "yes send it", "no cancel that", "what time is it", "hey Maria", "show me again", "scroll down", "yeah can you close the tab", "okay so how does this work"]) {
    assert.equal(isFillerUtterance(real), false, real);
  }
});
