import assert from "node:assert/strict";
import test from "node:test";
import { cleanTopic, findTutorialVideo, pickYouTubeVideo, toWatchUrl, videoCard, youtubeSearchUrl } from "./tutorial-video";

test("only single YouTube videos count, normalised to a watch link", () => {
  assert.equal(toWatchUrl("https://www.youtube.com/watch?v=abc123XYZ_-&t=5"), "https://www.youtube.com/watch?v=abc123XYZ_-");
  assert.equal(toWatchUrl("https://youtu.be/abc123XYZ"), "https://www.youtube.com/watch?v=abc123XYZ");
  assert.equal(toWatchUrl("https://m.youtube.com/watch?v=abc123XYZ"), "https://www.youtube.com/watch?v=abc123XYZ");
  for (const bad of ["http://www.youtube.com/watch?v=abc123XYZ", "https://www.youtube.com/playlist?list=PL1", "https://www.youtube.com/@channel", "https://evil.example/watch?v=abc123XYZ", "https://www.youtube.com/watch?v=<script>", "javascript:alert(1)", 5, undefined]) {
    assert.equal(toWatchUrl(bad), null, String(bad));
  }
});

test("the first video result is picked and its title is tidied", () => {
  const picked = pickYouTubeVideo([
    { title: "Some article", url: "https://example.com/post" },
    { title: "Video Editing for Beginners - YouTube", url: "https://www.youtube.com/watch?v=abc123XYZ" },
    { title: "Second", url: "https://www.youtube.com/watch?v=zzz999AAA" },
  ]);
  assert.deepEqual(picked, { title: "Video Editing for Beginners", url: "https://www.youtube.com/watch?v=abc123XYZ" });
  assert.equal(pickYouTubeVideo([{ title: "x", url: "https://example.com" }]), null);
  assert.equal(pickYouTubeVideo([]), null);
});

test("the card always has a row to press: the video, or a YouTube search", () => {
  const withVideo = videoCard("video editing", { title: "Great video", url: "https://www.youtube.com/watch?v=abc123XYZ" }, "c1");
  assert.equal(withVideo.items[0].url, "https://www.youtube.com/watch?v=abc123XYZ");
  assert.ok(withVideo.title.startsWith("Best video"));
  const without = videoCard("video editing", null, "c2");
  assert.equal(without.items[0].url, youtubeSearchUrl("video editing"));
  assert.ok(without.items[0].url!.startsWith("https://www.youtube.com/results?search_query="));
});

test("topics are cleaned and bounded", () => {
  assert.equal(cleanTopic("  video \u0007 editing  "), "video editing");
  assert.equal(cleanTopic("x".repeat(500)).length, 120);
  assert.equal(cleanTopic(42), "");
});

test("the client helper returns a video, or null on any failure", async () => {
  const ok = (async () => ({ ok: true, json: async () => ({ video: { title: "Great video", url: "https://www.youtube.com/watch?v=abc123XYZ" } }) })) as unknown as typeof fetch;
  assert.deepEqual(await findTutorialVideo({ topic: "editing", token: "t", fetcher: ok }), { title: "Great video", url: "https://www.youtube.com/watch?v=abc123XYZ" });
  const hostile = (async () => ({ ok: true, json: async () => ({ video: { title: "x", url: "https://evil.example/watch?v=abc123XYZ" } }) })) as unknown as typeof fetch;
  assert.equal(await findTutorialVideo({ topic: "editing", token: "t", fetcher: hostile }), null, "a non-YouTube link from the server is refused");
  const down = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
  assert.equal(await findTutorialVideo({ topic: "editing", token: "t", fetcher: down }), null);
  assert.equal(await findTutorialVideo({ topic: "", token: "t", fetcher: ok }), null);
});
