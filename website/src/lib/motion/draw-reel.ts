import type { Reel } from "./reel";

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const ease = (x: number) => 1 - (1 - clamp(x)) ** 4;
const ink = "#161431",
  paper = "#fffefa",
  violet = "#6243ec",
  mint = "#bdfbce";
const labels = {
  inbox: "Inbox",
  prompt: "Chat",
  checklist: "Brief",
  calendar: "Agenda",
  draft: "Draft",
  finish: "",
};
type Context = CanvasRenderingContext2D;

function backdrop(c: Context, w: number, h: number, t: number, light: boolean) {
  const base = c.createLinearGradient(0, 0, w * 0.4, h);
  const colors = light
    ? ["#fff9ef", "#ffe4e7", "#b6b2ff"]
    : ["#100f29", "#2b225e", "#6346ef"];
  colors.forEach((color, i) => base.addColorStop(i / 2, color));
  c.fillStyle = base;
  c.fillRect(0, 0, w, h);
  // Overlapping translucent ribbons turn as a continuous field behind the cuts.
  for (let j = 0; j < 4; j++) {
    const y = h * (0.68 + 0.15 * Math.sin(t * 6.283 + j * 0.72));
    const grad = c.createLinearGradient(0, y - h * 0.18, 0, y + h * 0.33);
    grad.addColorStop(0, light ? "#ffffffbb" : "#c1baffaa");
    grad.addColorStop(0.35, light ? "#f097ca55" : "#8172ffbb");
    grad.addColorStop(1, light ? "#9785ff11" : "#180a4c33");
    c.beginPath();
    c.moveTo(0, y + h * 0.08 * j);
    c.bezierCurveTo(
      w * 0.32,
      y - h * 0.42,
      w * 0.71,
      h * (1.17 - j * 0.09),
      w,
      y - h * 0.18,
    );
    c.lineTo(w, h);
    c.lineTo(0, h);
    c.closePath();
    c.fillStyle = grad;
    c.fill();
  }
}

export function drawReel(c: Context, reel: Reel, time: number, loop: boolean) {
  const { width: w, height: h } = c.canvas;
  const count = reel.shots.length;
  const pos = clamp(time) * count;
  const index = Math.min(count - 1, Math.floor(pos)),
    p = pos - index;
  const unit = Math.min(w, h) / 1000;
  function glyph(x: number, y: number, coords: number[][], color: string) {
    c.save();
    c.translate(x, y);
    c.strokeStyle = color;
    c.lineWidth = 6;
    c.lineJoin = "round";
    c.lineCap = "round";
    c.beginPath();
    coords.forEach(([a, b], i) => (i ? c.lineTo(a, b) : c.moveTo(a, b)));
    c.stroke();
    c.restore();
  }
  function card(
    x: number,
    y: number,
    width: number,
    height: number,
    r: number,
    color: string,
    shadow = false,
  ) {
    c.save();
    c.fillStyle = color;
    if (shadow) {
      c.shadowColor = "#1b10463d";
      c.shadowBlur = 36 * unit;
      c.shadowOffsetY = 18 * unit;
    }
    c.beginPath();
    c.roundRect(x, y, width, height, r);
    c.fill();
    c.restore();
  }
  function text(
    value: string,
    x: number,
    y: number,
    size: number,
    color: string,
    width = 800,
    weight = 600,
    align: CanvasTextAlign = "left",
  ) {
    c.fillStyle = color;
    c.textBaseline = "middle";
    c.textAlign = align;
    c.font = weight + " " + size + "px Arial";
    const fitted = Math.min(
      size,
      (size * width) / Math.max(1, c.measureText(value).width),
    );
    c.font = weight + " " + fitted + "px Arial";
    c.fillText(value, x, y);
    return c.measureText(value).width;
  }
  function mark(x: number, y: number, size: number, color: string) {
    c.save();
    c.translate(x, y);
    c.scale(size / 100, size / 100);
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(5, 79);
    c.lineTo(36, 13);
    c.bezierCurveTo(44, -3, 58, -3, 65, 14);
    c.lineTo(96, 79);
    c.bezierCurveTo(104, 101, 75, 106, 58, 87);
    c.lineTo(42, 66);
    c.bezierCurveTo(38, 91, -4, 110, 5, 79);
    c.fill();
    c.restore();
  }
  function cursor(x: number, y: number) {
    c.save();
    c.translate(x, y);
    c.shadowBlur = 9 * unit;
    c.shadowColor = "#0005";
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(18, 63);
    c.lineTo(30, 40);
    c.lineTo(56, 34);
    c.closePath();
    c.strokeStyle = paper;
    c.lineWidth = 7;
    c.lineJoin = "round";
    c.stroke();
    c.fillStyle = ink;
    c.fill();
    c.restore();
  }
  function frame(i: number, u: number) {
    const { view, title, rows } = reel.shots[i];
    const light = view === "calendar" || view === "prompt" || view === "finish";
    const fg = light ? ink : paper;
    backdrop(c, w, h, (i + u) / count, light);
    c.save();
    c.translate(w / 2, h / 2);
    c.scale(unit, unit);
    const W = w / unit,
      H = h / unit,
      wide = W > 1300,
      tall = H > 1300;
    const top = -H * 0.412;
    const isRearvy = /^rearvy( ai)?$/i.test(reel.brand);
    if (isRearvy) mark(-W * 0.414, top - 22, 45, fg);
    text(reel.brand, -W * 0.414 + (isRearvy ? 57 : 0), top, 39, fg, 380, 700);
    const step = 310 / count;
    for (let k = 0; k < count; k++) {
      const x = W * 0.414 - 310 + k * step;
      card(x, top - 3, step - 8, 7, 4, fg + "40");
      card(x, top - 3, (step - 8) * clamp(i + u - k), 7, 4, fg);
    }
    const reveal = ease(u * 5);
    const left = wide ? -415 : 0,
      titleY = wide ? -50 : tall ? -405 : -246;
    c.save();
    c.translate(left, titleY + 32 * (1 - reveal));
    if (view !== "finish") {
      const words = title.split(" ");
      const split =
        words.length >= 3 ? Math.ceil(words.length / 2) : words.length;
      const lines = [
        words.slice(0, split).join(" "),
        words.slice(split).join(" "),
      ].filter(Boolean);
      lines.forEach((line, k) =>
        text(
          line,
          0,
          (k - (lines.length - 1) / 2) * (tall ? 112 : 87) +
            22 * (1 - ease(u * 6 - k * 0.4)),
          tall ? 116 : 92,
          fg,
          wide ? 630 : 820,
          700,
          "center",
        ),
      );
    }
    c.restore();
    if (view === "finish") {
      c.translate(0, 20);
      rows.forEach((row, k) => {
        const v = ease((u - 0.14 * k) * 6);
        c.globalAlpha = v * (1 - ease((u - 0.52) * 7));
        text(row, 0, (k - 1) * 112 + 60 * (1 - v), 90, ink, 840, 700, "center");
      });
      const v = ease((u - 0.53) * 5);
      c.globalAlpha = v;
      if (isRearvy) mark(-65, -185 + 45 * (1 - v), 130, ink);
      text(title, 0, 56 + 45 * (1 - v), 116, ink, 850, 700, "center");
      c.restore();
      return;
    }
    c.translate(wide ? 362 : 0, wide ? 0 : tall ? 104 : 121);
    const scale = (wide ? 1 : tall ? 1 : 0.83) * (0.95 + 0.08 * u);
    c.scale(scale, scale);
    if (view === "inbox") {
      rows.forEach((row, k) => {
        const v = ease((u - 0.18 * k + 0.06) * 4.5);
        c.save();
        c.globalAlpha = v;
        c.translate(
          (k - 1) * 24 + 420 * (1 - v),
          (k - 1) * 172 + Math.sin(u * 6 + k) * 12,
        );
        c.rotate((k - 1) * 0.045 + 0.04 * (1 - v));
        card(-390, -76, 780, 152, 35, paper, true);
        card(-353, -40, 80, 80, 26, [violet, "#ec7351", "#167664"][k]);
        if (k === 0) {
          glyph(
            -313,
            0,
            [
              [-16, 16],
              [16, -16],
              [-12, -16],
            ],
            paper,
          );
          glyph(
            -313,
            0,
            [
              [16, -16],
              [16, 12],
            ],
            paper,
          );
        } else if (k === 1) {
          glyph(
            -313,
            0,
            [
              [-17, 14],
              [-17, -13],
              [17, -13],
              [17, 14],
              [-17, 14],
            ],
            paper,
          );
          glyph(
            -313,
            0,
            [
              [-17, -4],
              [17, -4],
            ],
            paper,
          );
        } else text("?", -313, 0, 49, paper, 64, 700, "center");
        text(row, -238, 0, 41, ink, 580, 600);
        c.restore();
      });
      cursor(
        345 - 130 * ease((u - 0.52) * 3),
        365 - 152 * ease((u - 0.52) * 3),
      );
    } else if (view === "prompt") {
      card(-419, -226, 838, 452, 51, ink, true);
      const total = rows.join("").length;
      let chars = Math.floor(clamp((u - 0.03) / 0.69) * total);
      rows.forEach((row, k) => {
        const y = -144 + k * 67;
        const width = text(
          row.slice(0, Math.max(0, chars)),
          -360,
          y,
          46,
          paper,
          710,
          500,
        );
        if (chars >= 0 && chars < row.length)
          card(-356 + width, y - 26, 5, 52, 2, mint);
        chars -= row.length;
      });
      for (let k = 0; k < 18; k++) {
        const a = 12 + 30 * (0.5 + 0.5 * Math.sin(k * 0.86 + u * 32));
        card(-356 + k * 13, 147 - a / 2, 7, a, 4, mint);
      }
      card(274, 91, 106, 106, 53, u > 0.87 ? mint : paper);
      glyph(
        327,
        144,
        [
          [-20, -2],
          [0, -22],
          [20, -2],
        ],
        ink,
      );
      glyph(
        327,
        144,
        [
          [0, -22],
          [0, 23],
        ],
        ink,
      );
      cursor(
        455 - 120 * ease((u - 0.62) * 4),
        283 - 129 * ease((u - 0.62) * 4),
      );
    } else {
      const calendar = view === "calendar",
        draft = view === "draft";
      c.translate(0, 70 * (1 - reveal));
      card(-406, -287, 812, 574, 43, paper, true);
      text(labels[view].toUpperCase(), -346, -214, 30, violet, 480, 700);
      if (calendar)
        for (let k = 0; k < 6; k++) card(-292 + k * 112, -309, 22, 60, 11, ink);
      if (draft)
        text("•  For review", 346, -214, 28, "#75532a", 220, 600, "right");
      card(-346, -164, 692, 2, 1, "#e1deef");
      rows.forEach((row, k) => {
        const v = ease((u - 0.06 - 0.19 * k) * 4);
        const y = (draft ? -96 : -83) + k * (draft ? 70 : 128);
        if (!draft) {
          card(-350, y - 49, 700, 98, 22, calendar ? "#edeaff" : "#eff8f2");
          card(
            -326,
            y - 28,
            56,
            56,
            calendar ? 16 : 28,
            calendar ? violet : v > 0.8 ? "#167664" : "#d2e8de",
          );
          if (calendar)
            text("0" + (k + 1), -298, y, 23, paper, 44, 700, "center");
          else if (v > 0.8)
            glyph(
              -298,
              y,
              [
                [-12, 0],
                [-4, 9],
                [13, -10],
              ],
              paper,
            );
        }
        c.save();
        c.globalAlpha = v;
        text(
          row,
          (draft ? -346 : -245) + 36 * (1 - v),
          y,
          41,
          ink,
          draft ? 688 : 563,
          draft ? 500 : 600,
        );
        c.restore();
      });
      if (draft) {
        card(-346, 148, 284, 86, 43, violet);
        text("Review draft", -204, 191, 33, paper, 232, 600, "center");
        cursor(
          166 - 291 * ease((u - 0.49) * 2.7),
          316 - 122 * ease((u - 0.49) * 2.7),
        );
      }
    }
    c.restore();
  }
  // Swap the scene under a full-height wipe. Clipping a second canvas text
  // pass can drop glyphs in GPU and headless exports.
  if (loop && time >= 1) return frame(0, 0);
  const transition = index < count - 1 || loop ? clamp((p - 0.91) / 0.09) : 0;
  if (transition < 0.5) frame(index, p);
  else frame((index + 1) % count, 0);
  if (transition > 0) {
    const v = transition * transition * (3 - 2 * transition);
    c.fillStyle = mint;
    c.fillRect(Math.round(w * (1 - 2 * v)), 0, w, h);
  }
}
