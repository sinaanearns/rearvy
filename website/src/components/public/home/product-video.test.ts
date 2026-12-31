import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ProductVideo } from "./product-video";

function mp4Atoms(buffer: Buffer, start = 0, end = buffer.length) {
  const atoms: { type: string; start: number; data: number; end: number }[] = [];
  let offset = start;
  while (offset + 8 <= end) {
    const storedSize = buffer.readUInt32BE(offset);
    const header = storedSize === 1 ? 16 : 8;
    assert.ok(offset + header <= end, "complete MP4 atom header");
    const size = storedSize === 1 ? Number(buffer.readBigUInt64BE(offset + 8)) : storedSize || end - offset;
    assert.ok(Number.isSafeInteger(size) && size >= header && offset + size <= end, "valid MP4 atom bounds");
    atoms.push({ type: buffer.toString("ascii", offset + 4, offset + 8), start: offset, data: offset + header, end: offset + size });
    offset += size;
  }
  assert.equal(offset, end, "no truncated MP4 atoms");
  return atoms;
}

test("video preview loads a poster without automatically downloading or playing the clip", () => {
  const html = renderToStaticMarkup(createElement(ProductVideo, {
    src: "/media/demo.mp4", poster: "/media/demo.webp", title: "Proposal demo",
    durationLabel: "0:18", description: "Illustrated sample brief to reviewed draft.",
  }));
  assert.match(html, /<video[^>]*poster="\/media\/demo.webp"/);
  assert.match(html, /preload="none"/);
  assert.match(html, /playsInline=""/);
  assert.match(html, /aria-label="Proposal demo. Illustrated sample brief to reviewed draft."/);
  assert.match(html, /<button[^>]*aria-label="Play Proposal demo · 0:18"/);
  assert.match(html, /<noscript><a href="\/media\/demo.mp4"/);
  assert.doesNotMatch(html, /autoPlay|autoplay|<video[^>]*controls=""/);
  assert.doesNotMatch(html, /<video[^>]*loop=""/);
});

test("looping repeats through native video playback while retaining the user-controlled start", () => {
  const html = renderToStaticMarkup(createElement(ProductVideo, {
    src: "/media/demo.mp4", title: "Business demo", durationLabel: "0:30", loop: true,
  }));
  assert.match(html, /<video[^>]*loop=""/);
  assert.match(html, /preload="none"/);
  assert.match(html, /aria-label="Play Business demo · 0:30"/);
  assert.doesNotMatch(html, /autoPlay|autoplay/);
});

test("autoplay loop removes the cover and provides muted inline playback with pause controls", () => {
  const html = renderToStaticMarkup(createElement(ProductVideo, {
    src: "/media/demo.mp4", title: "Business demo", durationLabel: "0:30", loop: true, autoPlay: true,
  }));
  for (const attribute of ["loop", "autoPlay", "muted", "playsInline", "controls"]) {
    assert.match(html, new RegExp(`<video[^>]*${attribute}=""`, "i"));
  }
  assert.match(html, /preload="metadata"/);
  assert.doesNotMatch(html, /Watch demo|<button|aria-label="Play Business demo/);
});

test("homepage uses shipped demo assets and keeps the stable video anchor", () => {
  const source = readFileSync(path.resolve("src/app/ai/page.tsx"), "utf8");
  assert.match(source, /id="ai-video-heading"/);
  assert.match(source, /<ProductVideo/);
  assert.match(source, /durationLabel="0:42"/);
  assert.doesNotMatch(source, /10x your profit|contact us for a trial|request-trial|rearvy-viewing/i);
  for (const asset of ["rearvy-maria.mp4", "rearvy-maria-preview.mp4", "rearvy-maria.webp", "rearvy-maria.en.vtt"]) {
    const version = asset.endsWith(".vtt") ? "" : "?v=devices";
    assert.ok(source.includes(`"/media/${asset}${version}"`));
    assert.ok(statSync(path.resolve("public/media", asset)).size > 500);
  }
});

test("a silent cover leaves the captioned explainer unmuted and ready to play on request", () => {
  const html = renderToStaticMarkup(createElement(ProductVideo, {
    src: "/full.mp4", preview: "/preview.mp4", captions: "/en.vtt", title: "Meet Maria", durationLabel: "0:42",
  }));
  const videos = html.match(/<video[^>]*>/g);
  assert.ok(videos && videos.length === 2);
  assert.match(videos[0], /src="\/full.mp4"/);
  assert.doesNotMatch(videos[0], /autoPlay|muted|loop/i);
  assert.match(videos[1], /muted/);
  assert.match(html, /<track kind="captions" src="\/en.vtt"/);
  assert.match(html, /Play with sound/);
});

test("the narrated product film streams inline at 1080p", () => {
  const video = readFileSync(path.resolve("public/media/rearvy-maria.mp4"));
  assert.equal(video.toString("ascii", 4, 8), "ftyp");
  assert.ok(video.length > 20_000 && video.length < 12_000_000, "1080p film is present and compact");
  const atoms = mp4Atoms(video);
  const movie = atoms.find(atom => atom.type === "moov");
  const media = atoms.find(atom => atom.type === "mdat");
  assert.ok(movie && media);
  assert.ok(movie.start < media.start, "faststart enables immediate playback");
  const children = mp4Atoms(video, movie.data, movie.end);
  const header = children.find(atom => atom.type === "mvhd");
  assert.ok(header);
  const version = video[header.data];
  assert.ok(version === 0 || version === 1);
  const timescale = video.readUInt32BE(header.data + (version === 1 ? 20 : 12));
  const duration = version === 1 ? Number(video.readBigUInt64BE(header.data + 24)) : video.readUInt32BE(header.data + 16);
  assert.equal(duration / timescale, 42, "duration matches the player");
  const tracks = children.filter(atom => atom.type === "trak");
  const byType = new Map(tracks.map(track => {
    const mdia = mp4Atoms(video, track.data, track.end).find(atom => atom.type === "mdia");
    assert.ok(mdia);
    const handler = mp4Atoms(video, mdia.data, mdia.end).find(atom => atom.type === "hdlr");
    assert.ok(handler);
    return [video.toString("ascii", handler.data + 8, handler.data + 12), track];
  }));
  assert.ok(byType.has("soun"), "includes a narration track");
  const picture = byType.get("vide");
  assert.ok(picture);
  const track = mp4Atoms(video, picture.data, picture.end).find(atom => atom.type === "tkhd");
  assert.ok(track);
  assert.equal(video.readUInt32BE(track.end - 8) / 65536, 1920);
  assert.equal(video.readUInt32BE(track.end - 4) / 65536, 1080);
});
