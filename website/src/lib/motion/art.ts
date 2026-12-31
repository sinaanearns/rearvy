import type { Brief, Style } from "./brief";
export const themes = ["Timeline", "Growth", "Focus"] as const;
export type Theme = (typeof themes)[number];
export function paint(
  c: CanvasRenderingContext2D,
  b: Brief,
  style: Style,
  theme: Theme,
  t: number,
  media?: CanvasImageSource & { width: number; height: number },
) {
  const { width: w, height: h } = c.canvas,
    unit = Math.min(w, h) / 720;
  const ease = (a: number, z: number) => {
    const u = Math.min(1, Math.max(0, (t - a) / (z - a)));
    return u * u * (3 - 2 * u);
  };
  const ink = "#0c1025",
    white = "#fff",
    accent = style.color;
  const rect = (
    x: number,
    y: number,
    W: number,
    H: number,
    r: number,
    color: string | CanvasGradient,
  ) => {
    c.fillStyle = color;
    c.beginPath();
    c.roundRect(x - W / 2, y - H / 2, W, H, r);
    c.fill();
  };
  const text = (
    s: string,
    x: number,
    y: number,
    size: number,
    color = white,
    max = 570,
  ) => {
    c.fillStyle = color;
    c.font = "650 " + size + "px Arial";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(s, x, y, max);
  };
  const play = (x: number, y: number, k: number) => {
    c.fillStyle = white;
    c.beginPath();
    c.moveTo(x - k * 0.38, y - k * 0.65);
    c.lineTo(x + k * 0.7, y);
    c.lineTo(x - k * 0.38, y + k * 0.65);
    c.fill();
  };
  const glow = c.createRadialGradient(
    w * (0.35 + 0.12 * Math.sin(t * 2 * Math.PI)),
    h * 0.25,
    0,
    w * 0.5,
    h * 0.35,
    Math.max(w, h) * 0.85,
  );
  glow.addColorStop(0, accent);
  glow.addColorStop(0.83, ink);
  c.fillStyle = glow;
  c.fillRect(0, 0, w, h);
  c.save();
  c.translate(w / 2, h / 2);
  c.scale(unit, unit);
  if (media) {
    const scale = Math.min(w / media.width, h / media.height) / unit;
    const W = media.width * scale,
      H = media.height * scale;
    c.drawImage(media, -W / 2, -H / 2, W, H);
    if (b.edit) {
      c.restore();
      return;
    }
  }
  const message =
    b.caption?.trim() ||
    (theme === "Growth"
      ? "Track your growth."
      : theme === "Focus"
        ? "Time to focus."
        : "Every cut counts.");
  const f = b.loop ? ease(0.85, 1) : 0;
  const open = ease(0.1, 0.23) * (1 - f),
    stage = ease(0.47, 0.6) * (1 - f);
  const pulse = Math.sin(t * Math.PI * 10 * style.tempo);
  const wide = w >= h;
  const size = wide ? 0.72 : 1;
  c.scale(size, size);
  const key = 1 - open;
  if (key > 0.001) {
    c.save();
    c.scale(key, key);
    for (let i = -2; i <= 2; i++)
      for (let j = -3; j <= 3; j++) {
        const d = i * i + j * j;
        if (!d) continue;
        const x = i * (239 + 240 * open),
          y = j * (239 + 240 * open);
        rect(x, y, 215, 215, 41, "#ffffff44");
        rect(x, y + 2, 211, 211, 41, "#111730ed");
        for (let k = -2; k <= 2; k++)
          rect(
            x + 16 * k,
            y,
            9,
            24 + 39 * Math.abs(Math.cos(d + k + t * 6.283)),
            5,
            "#cadaff",
          );
      }
    c.save();
    c.rotate(0.12 * Math.sin(t * 6.283) * Math.cos(t * 12.566));
    rect(0, 9, 222, 222, 49, "#8590ad");
    rect(0, 0, 222, 222, 49, white);
    text(b.title.slice(0, 1).toUpperCase(), 0, 4, 142, ink);
    c.restore();
    c.restore();
  }
  if (open > 0.001) {
    c.save();
    c.globalAlpha = open;
    c.scale(open, open);
    const x = wide ? -245 * stage : 0;
    c.translate(x, wide ? 0 : -129 * stage);
    const shrink = 1 - 0.26 * stage;
    c.scale(shrink, shrink);
    rect(0, 0, 453, 872, 70, "#b1bbd9");
    rect(0, 0, 444, 862, 66, ink);
    rect(0, -396, 111, 23, 13, "#02020b");
    text(b.title, 0, -315, 33, white, 360);
    const panel = c.createLinearGradient(-180, -245, 180, 10);
    panel.addColorStop(0, accent);
    panel.addColorStop(1, "#202751");
    rect(0, -111, 386, 268, 28, panel);
    const p = ease(0.22, 0.52);
    if (theme === "Growth") {
      for (let i = 0; i < 8; i++) {
        const H = (29 + i * 22) * ease(0.19 + i * 0.03, 0.36 + i * 0.03);
        rect(-141 + i * 40, -16 - H / 2, 26, H, 9, white);
      }
    } else if (theme === "Focus") {
      c.strokeStyle = white;
      c.lineWidth = 12;
      c.beginPath();
      c.arc(0, -112, 91, -Math.PI / 2, Math.PI * (2 * p - 0.5));
      c.stroke();
      text(Math.round(100 * p) + "%", 0, -108, 48);
    } else {
      const cut = ease(0.31, 0.35) * (1 - ease(0.425, 0.45));
      rect(0, -112, 129 * (1 - cut), 90 * (1 - cut), 25, "#fe2446");
      play(0, -112, 40 * (1 - cut));
      if (cut > 0.01) {
        c.save();
        c.translate(0, -112);
        c.scale(cut, cut);
        text(message, 0, 0, 38, white, 350);
        c.restore();
      }
    }
    for (let j = 0; j < 3; j++) {
      const a = ease(0.19 + j * 0.045, 0.32 + j * 0.045);
      rect(
        -129 + j * 129,
        101 + (1 - a) * 42,
        119,
        82,
        11,
        [accent, "#bdaaff", "#9deacb"][j],
      );
      play(-130 + j * 129, 101 + (1 - a) * 42, 23);
    }
    for (let i = 0; i < 61; i++)
      rect(
        -180 + i * 6,
        211,
        3.5,
        6 + 48 * Math.abs(Math.sin(i * 4 + t * 43 * style.tempo)),
        2,
        "#93f6de",
      );
    rect(-181 + 362 * p, 150, 4, 225, 2, white);
    rect(0, 320, 366, 16, 8, "#34374c");
    rect(-183 + 183 * p, 320, 366 * p, 16, 8, accent);
    rect(0, 402, 120, 5, 3, white);
    c.restore();
  }
  if (stage > 0.001) {
    c.save();
    c.globalAlpha = stage * ease(0.55, 0.65);
    c.translate(wide ? 215 : 0, wide ? 0 : 302);
    text(b.title, 0, 26 * (1 - stage), 74, white, wide ? 425 : 567);
    text(message, 0, 76, 36, "#e1e9ff");
    const z = ease(0.75, 0.85);
    rect(0, 166, 376 - 245 * z, 8 + 79 * z, 5 + 17 * z, "#fb254d");
    if (z > 0.1) play(0, 166, 32 * z + pulse * 1.7);
    c.restore();
  }

  const paper = ease(0.45, 0.53) * (1 - ease(0.67, 0.76));
  if (paper > 0.001) {
    c.save();
    const W = wide ? 1000 : 720,
      H = wide ? 1000 : 1280;
    c.beginPath();
    c.roundRect(
      (-W * paper) / 2,
      (-H * paper) / 2,
      W * paper,
      H * paper,
      54 * (1 - paper),
    );
    c.clip();
    rect(0, 0, W, H, 0, "#f8faff");
    const blue = "#133bb3";
    c.scale(paper, paper);
    const parts = message.split(/\s+/);
    const split = Math.floor(parts.length / 3);
    const words = [
      parts.slice(0, split).join(" "),
      parts
        .slice(split, Math.max(split + 1, Math.ceil((2 * parts.length) / 3)))
        .join(" "),
      parts
        .slice(Math.max(split + 1, Math.ceil((2 * parts.length) / 3)))
        .join(" "),
    ];
    c.font = "650 120px Arial";
    const selection = ease(0.54, 0.6);
    const span = Math.min(573, c.measureText(words[1]).width + 24);
    rect((-span * (1 - selection)) / 2, 0, span * selection, 130, 3, "#bddaff");
    for (let i = 0; i < 3; i++) {
      const reveal = ease(0.465 + i * 0.03, 0.545 + i * 0.03);
      c.globalAlpha = reveal;
      text(words[i], 0, (i - 1) * 184 + 64 * (1 - reveal), 120, blue, 590);
    }
    c.globalAlpha = ease(0.51, 0.56);
    c.translate(Math.min(174, span * (selection - 0.5)), 64);
    c.fillStyle = blue;
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(7, 45);
    c.lineTo(18, 32);
    c.lineTo(38, 30);
    c.fill();
    rect(59, 57, 161, 41, 20, blue);
    text(b.title || "Rearvy", 59, 59, 22, white, 140);
    c.restore();
  }
  c.restore();
}
