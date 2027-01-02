import {
  Input,
  ALL_FORMATS,
  BlobSource,
  CanvasSink,
  CanvasSource,
  Output,
  BufferTarget,
  Mp4OutputFormat,
  AudioBufferSink,
  AudioBufferSource,
} from "mediabunny";
import { rhythm, type Brief, type Style } from "./brief";
import { drawScene, type Artwork } from "./scene";
import { drawReel } from "./draw-reel";
import { shotTimes } from "./storyboard";
import { drawIllustrated } from "./illustrated";
import type { Reel } from "./reel";
import { paint, type Theme } from "./art";

const input = (file: Blob) =>
  new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
const aspect = (w: number, h: number) =>
  w / h > 1.2 ? "16:9" : h / w > 1.2 ? "9:16" : "1:1";
export const defaultStyle: Style = {
  color: "#647cf5",
  tempo: 1,
  ratio: "9:16",
  cuts: [],
};

export async function analyze(file: File): Promise<Style> {
  const tile = document.createElement("canvas");
  tile.width = 32;
  tile.height = 32;
  const ctx = tile.getContext("2d", { willReadFrequently: true })!;
  let prior: Uint8ClampedArray | undefined;
  const differences: number[] = [];
  const bins = new Map<number, { weight: number; color: string }>();
  let best = 0,
    color = "#747cac",
    ratio = "9:16",
    step = 0.5;
  function sample(image: HTMLCanvasElement | OffscreenCanvas | ImageBitmap) {
    ctx.drawImage(image, 0, 0, 32, 32);
    const pixels = ctx.getImageData(0, 0, 32, 32).data;
    let distance = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const rgb = [pixels[i], pixels[i + 1], pixels[i + 2]];
      const value = Math.max(...rgb);
      const saturation = value - Math.min(...rgb);
      if (value >= 80 && saturation >= 30 && pixels[i + 3] > 200) {
        const key = rgb.reduce((n, v) => n * 8 + (v >> 5), 0);
        const bin = bins.get(key) ?? {
          weight: 0,
          color: "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join(""),
        };
        bin.weight += saturation * value;
        bins.set(key, bin);
        if (bin.weight > best) {
          best = bin.weight;
          color = bin.color;
        }
      }
      if (prior)
        for (let j = 0; j < 3; j++)
          distance += Math.abs(prior[i + j] - pixels[i + j]);
    }
    if (prior) differences.push(distance / 3072);
    prior = pixels;
  }
  if (file.type.startsWith("image/")) {
    const image = await createImageBitmap(file);
    try {
      ratio = aspect(image.width, image.height);
      sample(image);
    } finally {
      image.close();
    }
  } else {
    const video = input(file);
    try {
      const track = await video.getPrimaryVideoTrack();
      if (!track) throw Error("Choose a playable reference video or image.");
      ratio = aspect(
        await track.getDisplayWidth(),
        await track.getDisplayHeight(),
      );
      const start = await track.getFirstTimestamp();
      step = ((await track.computeDuration()) - start) / 60;
      const sink = new CanvasSink(track, { width: 64, poolSize: 2 });
      for await (const frame of sink.canvasesAtTimestamps(
        Array.from({ length: 60 }, (_, i) => start + i * step),
      )) {
        if (frame) sample(frame.canvas);
      }
    } finally {
      video.dispose();
    }
  }
  if (!prior) throw Error("No reference frames could be decoded.");
  return { color, ratio, ...rhythm(differences, step) };
}

export async function render(
  b: Brief,
  style: Style,
  theme: Theme | Artwork | Reel,
  source: File | undefined,
  signal: AbortSignal,
  progress: (n: number) => void,
  soundtrack?: File,
  mix?: AudioBuffer,
) {
  if (b.edit && !source) throw Error("Choose a source video to edit.");
  if (!globalThis.VideoEncoder)
    throw Error(
      "MP4 export requires WebCodecs. Open Rearvy in Chrome or Edge on HTTPS or localhost.",
    );
  const music =
    !mix && !b.edit && soundtrack && !b.mute ? input(soundtrack) : null;
  const file = b.edit && source ? input(source) : null;
  try {
    const track = await file?.getPrimaryVideoTrack();
    if (file && !track) throw Error("The source has no supported video track.");
    const start = track ? (await track.getFirstTimestamp()) + b.start : 0;
    const available = track ? (await track.computeDuration()) - start : 60;
    const length = b.duration || Math.min(30, available);
    if (
      !(
        Number.isFinite(b.duration) &&
        start >= 0 &&
        b.start >= 0 &&
        length >= 1 &&
        length <= 60 &&
        length <= available + 0.01
      )
    )
      throw Error("Choose 1–60 seconds inside the source video.");
    const ratio =
      b.ratio ||
      (track
        ? aspect(await track.getDisplayWidth(), await track.getDisplayHeight())
        : style.ratio);
    const canvas = document.createElement("canvas");
    const opener =
      ratio === "16:9" &&
      typeof theme === "object" &&
      "shots" in theme &&
      theme.treatment === "opener";
    const w = (canvas.width = opener ? 1440 : ratio === "16:9" ? 1920 : 1080);
    const h = (canvas.height = opener ? 810 : ratio === "9:16" ? 1920 : 1080);
    const c = canvas.getContext("2d", { alpha: false })!;
    const video = new CanvasSource(canvas, {
      codec: "avc",
      bitrate: 6500000,
      keyFrameInterval: 2,
    });
    const output = new Output({
      format: new Mp4OutputFormat(),
      target: new BufferTarget(),
    });
    output.addVideoTrack(video, { frameRate: 30 });
    const sound = !b.mute
      ? await (file ?? music)?.getPrimaryAudioTrack()
      : null;
    if (music && !sound) throw Error("Choose a file containing audio.");
    const mixed = !b.edit && !b.mute ? mix : undefined;
    const audio =
      sound || mixed
        ? new AudioBufferSource({ codec: "aac", bitrate: 160000 })
        : null;
    if (audio) output.addAudioTrack(audio);
    const count = Math.round(length * 30);
    const timestamps = Array.from({ length: count }, (_, i) => start + i / 30);
    const frames = track
      ? new CanvasSink(track, {
          poolSize: 2,
          width: Math.min(1920, await track.getDisplayWidth()),
        }).canvasesAtTimestamps(timestamps)
      : null;
    await output.start();
    try {
      const beats = style.cuts.filter((at) => at < length);
      const markers = [0, ...beats, length];
      for (let i = 0; i < count; i++) {
        signal.throwIfAborted();
        const frame = await frames?.next();
        if (frames && (!frame || frame.done || !frame.value))
          throw Error("Could not decode the selected frame range.");
        const t = i / (count - 1);

        let phase = t;
        if (beats.length && !track) {
          const index = beats.filter((at) => at <= t * length).length;
          phase =
            0.75 * t +
            (0.25 *
              (index +
                (t * length - markers[index]) /
                  (markers[index + 1] - markers[index]))) /
              (markers.length - 1);
        }
        compose(
          c,
          b,
          style,
          theme,
          phase,
          i,
          count,
          frame && !frame.done ? frame.value?.canvas : undefined,
        );
        await video.add(i / 30, 1 / 30);
        if (i % 10 === 0) progress(Math.floor((i / count) * 95));
      }
      video.close();
      if (mixed && audio) {
        await audio.add(mixed);
        audio.close();
      } else if (sound && audio) {
        const finish = start + count / 30;
        let pcm: AudioBuffer | undefined;
        for await (const part of new AudioBufferSink(sound).buffers(
          start,
          finish,
        )) {
          signal.throwIfAborted();
          const rate = part.buffer.sampleRate;
          pcm ??= new AudioBuffer({
            sampleRate: rate,
            length: Math.round((rate * count) / 30),
            numberOfChannels: part.buffer.numberOfChannels,
          });
          const offset = Math.round((part.timestamp - start) * rate);
          for (let ch = 0; ch < pcm.numberOfChannels; ch++) {
            const data = part.buffer
              .getChannelData(ch)
              .subarray(Math.max(0, -offset), pcm.length - offset);
            if (data.length && offset < pcm.length)
              pcm.getChannelData(ch).set(data, Math.max(0, offset));
          }
        }
        if (!pcm)
          throw Error("No audio decoded. Choose mute to export silently.");
        await audio.add(pcm);
        audio.close();
      }
      await output.finalize();
    } catch (error) {
      await output.cancel().catch(() => {});
      throw error;
    }
    const blob = new Blob([output.target.buffer!], { type: "video/mp4" });
    const check = input(blob);
    try {
      const result = await check.getPrimaryVideoTrack();
      if (
        !result ||
        (await result.getDisplayWidth()) !== w ||
        (await result.getDisplayHeight()) !== h ||
        Math.abs((await result.computeDuration()) - count / 30) > 0.034 ||
        ((sound || mixed) && !(await check.getPrimaryAudioTrack()))
      )
        throw Error("MP4 validation failed.");
    } finally {
      check.dispose();
    }
    progress(100);
    return blob;
  } finally {
    file?.dispose();
    music?.dispose();
  }
}

function compose(
  c: CanvasRenderingContext2D,
  b: Brief,
  style: Style,
  theme: Theme | Artwork | Reel,
  phase: number,
  i: number,
  count: number,
  media?: HTMLCanvasElement | OffscreenCanvas,
) {
  if (typeof theme === "object" && !media) {
    if ("shots" in theme && theme.treatment && c.canvas.width > c.canvas.height)
      drawIllustrated(c, theme, i, count, b.loop);
    else if ("shots" in theme) drawReel(c, theme, phase, b.loop);
    else drawScene(c, theme, phase, b.loop);
  } else
    paint(
      c,
      b,
      style,
      typeof theme === "object" ? "Timeline" : theme,
      phase,
      media,
    );
  if (media && b.title) {
    const { width: w, height: h } = c.canvas;
    const reveal = Math.min(
      1,
      i / 10,
      (count - 1 - i) / 10,
      (3.5 - i / 30) * 3,
    );
    if (reveal > 0) {
      c.save();
      c.globalAlpha = reveal;
      c.translate(w / 2, h * 0.79 + (1 - reveal) * 40);
      c.fillStyle = "#0b1027e8";
      c.beginPath();
      c.roundRect(-w * 0.38, -54, w * 0.76, 108, 24);
      c.fill();
      c.fillStyle = style.color;
      c.fillRect(-w * 0.32, 46, w * 0.64 * reveal, 6);
      c.fillStyle = "white";
      c.textAlign = "center";
      c.font = "bold 52px Arial";
      c.fillText(b.title, 0, 16, w * 0.69);
      c.restore();
    }
  }
}

export async function preview(
  dest: HTMLCanvasElement,
  b: Brief,
  style: Style,
  theme: Theme | Artwork | Reel,
  source: File | undefined,
  signal: AbortSignal,
) {
  const file = b.edit && source ? input(source) : null;
  try {
    const track = await file?.getPrimaryVideoTrack();
    if (file && !track) throw Error("Choose a playable source video.");
    const ratio =
      b.ratio ||
      (track
        ? aspect(await track.getDisplayWidth(), await track.getDisplayHeight())
        : style.ratio);
    const tile = document.createElement("canvas");
    tile.width = ratio === "16:9" ? 1920 : 1080;
    tile.height = ratio === "9:16" ? 1920 : 1080;
    const start = track ? (await track.getFirstTimestamp()) + b.start : 0;
    const length =
      b.duration ||
      (track ? Math.min(30, (await track.computeDuration()) - start) : 30);
    const sink = track
      ? new CanvasSink(track, { width: 480, poolSize: 1 })
      : null;
    const strip = document.createElement("canvas");
    strip.width = 1440;
    strip.height = Math.round((480 * tile.height) / tile.width);
    const ctx = strip.getContext("2d")!;
    const times = track
      ? [Math.min(0.15, 1 / length), 0.5, 0.85]
      : typeof theme === "object" && "shots" in theme
        ? theme.treatment === "directed"
          ? shotTimes(theme.shots).map((s) => s.preview)
          : theme.treatment === "opener"
            ? [0, 0.24, 0.52, 0.88]
            : theme.shots.map((_, i) =>
                theme.treatment === "illustrated"
                  ? (4 * i + (i === theme.shots.length - 1 ? 4.6 : 3.44)) /
                    (4 * theme.shots.length + 1)
                  : (i + 0.8) / theme.shots.length,
              )
        : [0.04, 0.36, 0.61, 0.81];
    const width = strip.width / times.length;
    for (const [i, t] of times.entries()) {
      signal.throwIfAborted();
      const frame = await sink?.getCanvas(start + t * length);
      if (sink && !frame)
        throw Error("Preview is outside the source. Adjust start or length.");
      compose(
        tile.getContext("2d")!,
        b,
        style,
        theme,
        t,
        Math.round(t * length * 30),
        Math.round(length * 30),
        frame?.canvas,
      );
      const height = (width * tile.height) / tile.width;
      ctx.drawImage(tile, i * width, 0, width, height);
    }
    signal.throwIfAborted();
    dest.width = strip.width;
    dest.height = Math.round((width * tile.height) / tile.width);
    dest.getContext("2d")!.drawImage(strip, 0, 0);
  } finally {
    file?.dispose();
  }
}

export async function referenceFrames(
  file: File | undefined,
  signal: AbortSignal,
) {
  const frames: string[] = [];
  const samples: HTMLCanvasElement[] = [];
  let image: HTMLCanvasElement | undefined;
  function capture(bitmap: ImageBitmap | OffscreenCanvas | HTMLCanvasElement) {
    signal.throwIfAborted();
    const scale = Math.min(1, 800 / Math.max(bitmap.width, bitmap.height));
    const thumb = document.createElement("canvas");
    thumb.width = Math.max(1, Math.round(bitmap.width * scale));
    thumb.height = Math.max(1, Math.round(bitmap.height * scale));
    thumb.getContext("2d")!.drawImage(bitmap, 0, 0, thumb.width, thumb.height);
    samples.push(thumb);
    if (!image) {
      image = document.createElement("canvas");
      const fit = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
      image.width = Math.max(1, Math.round(bitmap.width * fit));
      image.height = Math.max(1, Math.round(bitmap.height * fit));
      image
        .getContext("2d")!
        .drawImage(bitmap, 0, 0, image.width, image.height);
    }
  }
  if (file?.type.startsWith("image/")) {
    const bitmap = await createImageBitmap(file);
    try {
      capture(bitmap);
    } finally {
      bitmap.close();
    }
  } else if (file) {
    const movie = input(file);
    try {
      const track = await movie.getPrimaryVideoTrack();
      if (!track) throw Error("Cannot read the reference.");
      const start = await track.getFirstTimestamp(),
        length = (await track.computeDuration()) - start;
      const sink = new CanvasSink(track, {
        width: Math.min(1440, await track.getDisplayWidth()),
        poolSize: 1,
      });
      for await (const frame of sink.canvasesAtTimestamps(
        [0.08, 0.31, 0.54, 0.77, 0.94].map((t) => start + t * length),
      ))
        if (frame) capture(frame.canvas);
    } finally {
      movie.dispose();
    }
  }
  if (samples.length) {
    const first = samples[0];
    const sheet = document.createElement("canvas");
    const horizontal = first.width < first.height;
    const cols = horizontal ? samples.length : 1,
      rows = horizontal ? 1 : samples.length;
    const scale = Math.min(
      1,
      1440 / Math.max(first.width * cols, first.height * rows),
    );
    const width = Math.max(1, Math.round(first.width * scale)),
      height = Math.max(1, Math.round(first.height * scale));
    sheet.width = cols * width;
    sheet.height = rows * height;
    const ctx = sheet.getContext("2d")!;
    samples.forEach((sample, i) =>
      ctx.drawImage(
        sample,
        (i % cols) * width,
        Math.floor(i / cols) * height,
        width,
        height,
      ),
    );
    frames.push(sheet.toDataURL("image/jpeg", 0.8));
  }
  if (file && !frames.length) throw Error("No reference frames decoded.");
  return { frames, image, samples, frameCount: samples.length };
}
