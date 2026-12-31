import { z } from "zod";
const color = z.string().regex(/^#[0-9a-f]{6}([0-9a-f]{2})?$/i);
const unit = z.number().min(0).max(1);
const coordinate = z.number().min(-2000).max(3000);
const key = z.tuple([
  unit,
  coordinate,
  coordinate,
  z.number().min(0).max(8),
  unit,
  z.number().min(-720).max(720),
]);
const box = z.tuple([
  coordinate,
  coordinate,
  z.number().positive().max(4000),
  z.number().positive().max(4000),
]);
export const sceneSchema = z
  .object({
    description: z.string().max(600).default("Custom animation"),
    narration: z.string().max(1000),
    background: z.array(color).min(1).max(6),
    layers: z
      .array(
        z
          .object({
            kind: z.enum(["rect", "ellipse", "text", "path", "crop"]),
            box,
            fill: color.default("#ffffff"),
            end: color.optional(),
            radius: z.number().min(0).max(1000).default(0),
            glow: z.number().min(0).max(120).default(0),
            stroke: z.number().min(0).max(90).default(0),
            text: z.string().max(120).optional(),
            path: z
              .string()
              .max(2000)
              .regex(/^[Mm][MmLlHhVvCcQqSsTtZzAa0-9., +\-]+$/)
              .optional(),
            crop: box.optional(),
            frame: z.number().int().min(0).max(4).optional(),
            keys: z
              .array(key)
              .min(1)
              .max(20)
              .default([[0, 0, 0, 1, 1, 0]]),
          })
          .superRefine((l, c) => {
            if (
              (l.kind === "text" && !l.text) ||
              (l.kind === "path" && !l.path) ||
              (l.kind === "crop" && !l.crop)
            )
              c.addIssue({ code: "custom", message: "Missing layer content" });
            if (l.keys.some((k, i) => i && k[0] <= l.keys[i - 1][0]))
              c.addIssue({
                code: "custom",
                message: "Key times must increase",
              });
          }),
      )
      .min(1)
      .max(64),
  })
  .refine(
    (s) =>
      s.layers.some(
        (l) =>
          l.keys.length > 1 &&
          l.keys.some((k) => k.slice(1).some((v, i) => v !== l.keys[0][i + 1])),
      ),
    "Expected motion",
  );
export type Scene = z.infer<typeof sceneSchema>;
export type Artwork = {
  scene: Scene;
  image?: HTMLCanvasElement;
  samples?: HTMLCanvasElement[];
};
export function interpolate(keys: Scene["layers"][number]["keys"], t: number) {
  const i = keys.findIndex((k) => k[0] >= t);
  if (i < 0) return keys[keys.length - 1];
  if (!i) return keys[0];
  const a = keys[i - 1],
    b = keys[i],
    u = (t - a[0]) / (b[0] - a[0]);
  return a.map((v, j) => v + (b[j] - v) * u * u * (3 - 2 * u));
}
export function drawScene(
  c: CanvasRenderingContext2D,
  art: Artwork,
  time: number,
  loop: boolean,
) {
  const { scene } = art;
  const { width: w, height: h } = c.canvas;
  const unit = Math.min(w, h) / 1000;
  function draw(t: number) {
    const bg = c.createLinearGradient(0, 0, w, h);
    scene.background.forEach((color, i) =>
      bg.addColorStop(
        i / Math.max(scene.background.length - 1, 1),
        color.slice(0, 7),
      ),
    );
    c.fillStyle = bg;
    c.fillRect(0, 0, w, h);
    for (const l of scene.layers) {
      const image =
        l.frame === undefined
          ? art.image
          : (art.samples?.[l.frame] ?? art.image);
      const [, dx, dy, s, a, angle] = interpolate(l.keys, t);
      if (s < 0.0001 || a === 0) continue;
      const [cx, cy, bw, bh] = l.box,
        W = (bw * w) / 1000,
        H = (bh * h) / 1000;
      c.save();
      c.translate(((cx + dx) * w) / 1000, ((cy + dy) * h) / 1000);
      c.rotate((angle * Math.PI) / 180);
      c.scale(s, s);
      c.globalAlpha = a;
      const gradient = c.createLinearGradient(-W / 2, -H / 2, W / 2, H / 2);
      gradient.addColorStop(0, l.fill);
      gradient.addColorStop(1, l.end || l.fill);
      c.fillStyle = c.strokeStyle = gradient;
      if (l.glow) {
        c.shadowColor = l.fill;
        c.shadowBlur = l.glow * unit;
      }
      c.lineWidth = l.stroke * unit;
      c.lineJoin = "round";
      c.lineCap = "round";
      if (l.kind === "text") {
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.font = "bold " + H + "px Arial";
        const str = l.text!;
        const numeric = /^\d[\d,]*%?$/.test(str);
        if (
          str.length > 1 &&
          numeric &&
          l.keys[0][4] === 0 &&
          Number.isFinite(Number(str.replace(/[, %]/g, "")))
        ) {
          const end = Number(str.replace(/[, %]/g, ""));
          const count = Math.round(
            end * (1 - Math.pow(1 - Math.min(1, t * 1.9), 3)),
          );
          c.font = "bold " + H + "px Arial";
          c.fillText(
            (str.includes(",")
              ? count.toLocaleString("en-US")
              : String(count)) + (str.endsWith("%") ? "%" : ""),
            0,
            0,
            W,
          );
          c.restore();
          continue;
        }
        const m = c.measureText(str).width;
        if (str.length === 1) c.font = "900 " + H * 1.65 + "px Arial";
        else if (m > W) c.font = "bold " + (H * W) / m + "px Arial";
        c.fillText(str, 0, 0, W);
      } else if (l.kind === "path") {
        c.translate(-W / 2, -H / 2);
        const coords = l.path!.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
        const localHeight = Math.max(...coords.filter((_, i) => i % 2));
        const height =
          localHeight > 0 &&
          localHeight <= l.box[3] &&
          localHeight < 700 &&
          coords.length > 4
            ? localHeight
            : 1000;
        const localWidth = Math.max(...coords.filter((_, i) => !(i % 2)));
        const width =
          localWidth > 0 &&
          localWidth <= l.box[2] &&
          localWidth < 700 &&
          Math.min(...coords.filter((_, i) => !(i % 2))) < localWidth * 0.6
            ? localWidth
            : 1000;
        if (coords.length === 4 && coords[1] === coords[3] && W > H * 6) {
          const y = H / 2;
          c.fillRect(0, y, W, unit * 2);
          const spacing = W / 40;
          for (let n = 0; n < 42; n++) {
            const tick = (n % 5 === 0 ? 0.72 : 0.43) * H;
            const x = (n - (1 - t)) * spacing;
            if (x >= 0 && x <= W) c.fillRect(x, y - tick / 2, unit * 3, tick);
          }
          c.restore();
          continue;
        }
        if (l.stroke && l.path!.includes("C") && W > w * 0.7) {
          c.beginPath();
          c.rect(-unit * 20, -H, unit * 40 + W * Math.min(1, t * 2.8), H * 3);
          c.clip();
        }
        c.scale(W / width, H / height);
        const path = new Path2D(l.path!);
        if (l.stroke || coords.length === 4) {
          c.lineWidth = ((l.stroke || 3) * unit * 1000) / Math.max(W, H);
          c.stroke(path);
        } else c.fill(path);
      } else {
        c.beginPath();
        if (l.kind === "ellipse" && l.glow > 50) {
          const halo = c.createRadialGradient(0, 0, 0, 0, 0, Math.max(W, H));
          halo.addColorStop(0, l.fill);
          halo.addColorStop(1, l.fill.slice(0, 7) + "00");
          c.fillStyle = halo;
          c.fillRect(
            -Math.max(W, H),
            -Math.max(W, H),
            Math.max(W, H) * 2,
            Math.max(W, H) * 2,
          );
          c.restore();
          continue;
        }
        if (l.kind === "ellipse")
          c.ellipse(0, 0, W / 2, H / 2, 0, 0, Math.PI * 2);
        else c.roundRect(-W / 2, -H / 2, W, H, l.radius * unit);
        if (l.kind === "crop" && image) {
          const [x, y, r, d] = l.crop!;
          c.clip();
          c.drawImage(
            image,
            (x * image.width) / 1000,
            (y * image.height) / 1000,
            (r * image.width) / 1000,
            (d * image.height) / 1000,
            -W / 2,
            -H / 2,
            W,
            H,
          );
        } else if (l.stroke) c.stroke();
        else c.fill();
      }
      c.restore();
    }
  }
  draw(time);
  if (loop && time > 0.91) {
    const u = Math.min(1, (time - 0.91) / 0.09);
    c.save();
    c.beginPath();
    c.rect(0, 0, w * u * u * (3 - 2 * u), h);
    c.clip();
    draw(0);
    c.restore();
  }
}
