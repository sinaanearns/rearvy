import type { Scene } from "./scene";
type Layer = Scene["layers"][number];

// Find isolated product cards on uniform backgrounds. A vision model can be
// off by a factor of the aspect ratio when predicting crop coordinates.
function islands(image: HTMLCanvasElement) {
  const thumb = document.createElement("canvas");
  const w = (thumb.width = 480),
    h = (thumb.height = Math.round((480 * image.height) / image.width));
  if (h < 100 || h > 1100) return [];
  const c = thumb.getContext("2d")!;
  c.drawImage(image, 0, 0, w, h);
  const rgb = c.getImageData(0, 0, w, h).data;
  const bins = new Map<number, number>();
  for (let i = 0; i < rgb.length; i += 4) {
    const n = (rgb[i] >> 3) * 1024 + (rgb[i + 1] >> 3) * 32 + (rgb[i + 2] >> 3);
    bins.set(n, (bins.get(n) || 0) + 1);
  }
  const [mode, freq] = [...bins.entries()].sort((a, b) => b[1] - a[1])[0];
  if (freq < w * h * 0.32) return [];
  const base = [mode >> 10, (mode >> 5) & 31, mode & 31].map((v) => v * 8 + 4);
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++)
    if (base.some((v, j) => Math.abs(v - rgb[i * 4 + j]) > 9)) mask[i] = 1;
  const regions: { x: number; y: number; width: number; height: number }[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const todo = [i];
    mask[i] = 0;
    let left = w,
      right = 0,
      top = h,
      bottom = 0;
    for (let j = 0; j < todo.length; j++) {
      const k = todo[j],
        x = k % w,
        y = Math.floor(k / w);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      for (const adj of [
        k - w,
        k + w,
        x > 0 ? k - 1 : -1,
        x < w - 1 ? k + 1 : -1,
      ])
        if (mask[adj]) {
          mask[adj] = 0;
          todo.push(adj);
        }
    }
    if (
      todo.length < w * h * 0.006 ||
      right - left < w * 0.06 ||
      bottom - top < h * 0.05
    )
      continue;
    regions.push({
      x: (500 * (left + right + 1)) / w,
      y: (500 * (top + bottom + 1)) / h,
      width: (1000 * (right - left + 1)) / w,
      height: (1000 * (bottom - top + 1)) / h,
    });
  }
  return regions;
}
export function register(
  scene: Scene,
  image: HTMLCanvasElement | undefined,
  ratio: string,
) {
  const layers = scene.layers,
    crops = layers.filter((l) => l.kind === "crop");
  const [rw0, rh0] = ratio.split(":").map(Number);
  if (image) {
    const sequence = crops.filter(
      (l) => l.frame !== undefined && l.box[2] >= 800 && l.box[3] >= 750,
    );
    if (sequence.length > 1) {
      const factor = image.width / image.height / (rw0 / rh0);
      const width = Math.min(1, factor),
        height = Math.min(1, 1 / factor);
      const titles = layers.filter((l) => l.kind === "text");
      const size = titles.length ? 0.68 : 0.98;
      for (const [index, layer] of sequence.entries()) {
        layer.crop = [0, 0, 1000, 1000];
        layer.box = [
          500,
          titles.length ? 555 : 500,
          width * size * 1000,
          height * size * 1000,
        ];
        layer.radius = 36;
        // Short blends avoid two illegible overlapping screens for seconds.
        const t = index / sequence.length;
        const blend = Math.min(0.048, 0.32 / sequence.length);
        const end = (index + 1) / sequence.length;
        layer.keys = [
          [t, 0, 0, 1, index ? 0 : 1, 0],
          [t + blend, 0, 0, 1, 1, 0],
          [end, 0, 0, 1.03, 1, 0],
        ];
        if (end < 1) layer.keys.push([end + blend, 0, 0, 1.03, 0, 0]);
      }
      titles.forEach((l, i) => {
        if (i < 2) l.box = [500, 92 + i * 72, 820, i ? 42 : 70];
      });
    }
  }
  for (const l of layers)
    if (l.kind === "ellipse" && l.box[2] === l.box[3])
      l.box[3] = (l.box[2] * rw0) / rh0;
  if (image && crops.length >= 3 && crops.every((l) => l.frame === undefined)) {
    const regions = islands(image);
    if (regions.length >= 4 && regions.length <= 18) {
      const [rw, rh] = ratio.split(":").map(Number);
      const aspect = image.width / image.height / (rw / rh);
      const sx = Math.min(1, aspect),
        sy = Math.min(1, 1 / aspect);
      const cards: Layer[] = regions.map(({ x, y, width, height }, i) => {
        const source = crops[i % crops.length];
        const center = Math.hypot(x - 500, y - 500) < 140;
        const delay = center ? 0 : 0.03 + (0.22 * i) / regions.length;
        const dx = (x - 500) * sx,
          dy = (y - 500) * sy;
        return {
          ...source,
          kind: "crop",
          box: [500 + dx, 500 + dy, width * sx, height * sy],
          crop: [x - width / 2, y - height / 2, width, height],
          radius: 0,
          stroke: 0,
          glow: 0,
          keys: [
            [0, 0, 0, center ? 0.92 : 0.78, center ? 1 : 0, 0],
            ...(delay
              ? [
                  [
                    delay,
                    dx * 0.12,
                    dy * 0.12,
                    0.85,
                    0,
                    0,
                  ] as Layer["keys"][number],
                ]
              : []),
            [delay + 0.23, 0, 0, 1, 1, 0],
            [0.69, -dx * 0.035, -dy * 0.035, center ? 1.06 : 1, 1, 0],
            [1, 0, 0, center ? 0.92 : 0.78, center ? 1 : 0, 0],
          ],
        };
      });
      const background = image.getContext("2d")!.getImageData(0, 0, 1, 1).data;
      const color =
        "#" +
        Array.from(background.slice(0, 3), (v) =>
          v.toString(16).padStart(2, "0"),
        ).join("");
      return { ...scene, background: [color], layers: cards };
    }
  }
  const foreground = layers.filter((l) => l.box[2] < 950 || l.kind === "path");
  if (foreground.length > 1) {
    const bottom = Math.max(...foreground.map((l) => l.box[1] + l.box[3] / 2));
    if (bottom < 590 && bottom > 280) {
      const stretch = 900 / bottom;
      for (const layer of layers) {
        layer.box[1] *= stretch;
        layer.box[3] *= stretch;
      }
    }
  }
  // Reconcile adjacent numeric labels and prevent collisions while counting.
  const numbers = layers.filter(
    (l) => l.kind === "text" && /^\d[\d,]*%?$/.test(l.text || ""),
  );
  if (numbers.length >= 3) {
    for (const label of numbers) {
      label.box[2] = Math.min(
        label.box[2],
        Math.abs(label.box[0] - 500) > 280 ? 310 : 440,
      );
      if (label.box[0] < 200) label.box[0] = 95;
      if (label.box[0] > 800) label.box[0] = 905;
    }
  }
  // Reattach small markers to a chart's curve using its actual geometry.
  const curve = layers.find(
    (l) =>
      l.kind === "path" && l.stroke && l.box[2] > 750 && l.path?.includes("C"),
  );
  const dots = layers.filter((l) => l.kind === "ellipse" && l.box[2] < 45);
  if (curve && dots.length > 1 && curve.path) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", curve.path);
    const length = path.getTotalLength();
    const [x, y, w, h] = curve.box;
    const coords = curve.path.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
    const ymax = Math.max(...coords.filter((_, i) => i % 2));
    const height = ymax > 0 && ymax <= h && ymax < 700 ? ymax : 1000;
    for (const dot of dots) {
      let lo = 0,
        hi = length;
      for (let i = 0; i < 14; i++) {
        const mid = (lo + hi) / 2;
        if (
          path.getPointAtLength(mid).x <
          ((dot.box[0] - x + w / 2) * 1000) / w
        )
          lo = mid;
        else hi = mid;
      }
      dot.box[1] = y - h / 2 + (path.getPointAtLength(lo).y * h) / height;
      dot.box[3] =
        (dot.box[2] * Number(ratio.split(":")[0])) /
        Number(ratio.split(":")[1]);
    }
    for (const label of numbers) label.box[3] = Math.min(label.box[3], 225);
    for (const label of layers)
      if (
        label.kind === "text" &&
        !numbers.includes(label) &&
        label.box[1] < 400
      )
        label.box[1] = Math.min(170, label.box[1]);
  }
  return scene;
}
