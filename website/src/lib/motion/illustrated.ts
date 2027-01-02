import { puzzle, turns } from "./puzzle";
import { shotTimes, type Board } from "./storyboard";
import { drawScene } from "./scene";
import type { Reel } from "./reel";
type C = CanvasRenderingContext2D;

// One private scratch surface per output canvas. It is released with the job.
const buffers = new WeakMap<C, HTMLCanvasElement>();
function scratch(c: C, width: number, height: number) {
  let canvas = buffers.get(c);
  if (!canvas) {
    canvas = document.createElement("canvas");
    buffers.set(c, canvas);
  }
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.reset();
  return ctx;
}
const sat = (x: number) => Math.min(1, Math.max(x, 0));
function ease(f: number, a: number, b: number) {
  const t = sat((f - a) / (b - a));
  return t * t * (3 - 2 * t);
}
function out(f: number, a: number, b: number) {
  return 1 - (1 - sat((f - a) / (b - a))) ** 4;
}
function layer(
  c: C,
  x: number,
  y: number,
  s: number,
  fn: () => void,
  angle = 0,
) {
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  c.scale(s, s);
  fn();
  c.restore();
}
function box(
  c: C,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  color: string | CanvasGradient,
) {
  c.fillStyle = color;
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fill();
}
function gradient(c: C, y: number, h: number, ...colors: string[]) {
  const g = c.createLinearGradient(0, y, 0, y + h);
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
  return g;
}
function light(
  c: C,
  x: number,
  y: number,
  r: number,
  col: string,
  stretch = 1,
) {
  layer(c, x, y, 1, () => {
    c.scale(1, stretch);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, col);
    g.addColorStop(1, col.slice(0, 7) + "00");
    c.fillStyle = g;
    c.fillRect(-r, -r, r * 2, r * 2);
  });
}
function type(
  c: C,
  text: string,
  x: number,
  y: number,
  font: string,
  color: string,
  width: number,
) {
  c.fillStyle = color;
  c.font = font;
  c.textAlign = "center";
  c.fillText(text, x, y, width);
}
function stroke(c: C, path: string, color: string, w: number) {
  c.strokeStyle = color;
  c.lineWidth = w;
  c.lineCap = "round";
  c.stroke(new Path2D(path));
}
function label(
  c: C,
  text: string,
  x: number,
  y: number,
  start: number,
  f: number,
  italic = false,
) {
  c.save();
  c.font = italic
    ? 'italic 159px "Baskerville Old Face",Georgia,serif'
    : '500 148px "Helvetica Neue",Arial';
  c.textAlign = "left";
  const w = c.measureText(text).width;
  c.translate(x, y);
  c.scale(Math.min(1, 985 / w), 1);
  let n = 0,
    second = false;
  for (const [i, ch] of [...text].entries()) {
    const delay = ch === "." && italic ? 74 : start + n * 0.7;
    const p = sat((f - delay) / (ch === "." ? 6 : 10));
    const sweep = (f - 79) * 78;
    const dx = c.measureText(text.slice(0, i)).width;
    c.globalAlpha = ease(p, 0, 0.65);
    c.fillStyle = !italic || Math.abs(dx - sweep) < 60 ? "white" : "#b7f5ff";
    c.filter = p < 1 ? "blur(" + (1 - p) * 8 + "px)" : "none";
    c.fillText(ch, dx, 55 * (1 - out(p, 0, 1)) - 6 * Math.sin(p * Math.PI));
    if (ch === " " && !second) {
      n = (italic ? 8 : 7) / 0.7;
      second = true;
    } else n++;
  }
  c.restore();
}
const figures = [
  "M0 1100 Q180 1040 225 861 L168 730 Q89 709 138 615 L80 536 Q135 452 148 416 Q221 339 320 384 Q410 306 511 390 L590 767 L622 1440 H0Z",
  "M1910 1440 L1990 413 Q2080 325 2190 400 Q2310 363 2395 525 L2336 645 Q2420 729 2321 777 L2274 868 Q2300 1010 2560 1115 V1440Z",
  "M71 1440 Q120 1070 505 955 Q618 920 611 784 L575 674 Q471 686 502 553 L549 532 L457 391 Q530 127 692 219 Q854 105 962 296 L931 328 L921 480 Q1020 476 984 596 L952 621 L1000 1440Z",
  "M1584 1440 L1722 577 L1640 309 Q1751 182 1860 288 Q2070 235 2092 446 L2051 464 L2000 576 Q2107 678 1967 742 L1930 836 L1982 927 Q2300 1050 2510 1440Z",
  "M425 1440 Q510 1100 770 1019 L798 976 Q707 865 831 747 Q872 688 1098 634 L1095 550 Q964 526 1038 391 L1099 377 L1082 241 L1096 190 Q1045 159 1044 112 Q1081 137 1155 0 H1614 Q1682 164 1726 198 L1675 244 Q1697 303 1621 443 Q1739 508 1612 603 L1570 649 Q1795 711 1792 814 Q1893 922 1796 1008 Q2110 1060 2200 1440Z",
];
const hands = [
  "M740 1440 Q782 1320 865 1058 L1017 931 Q1040 916 1040 966 L1030 978 Q1051 995 1013 1048 Q1060 1013 1042 1077 L971 1166 Q949 1297 1030 1265 L1081 1297 Q1030 1406 944 1440Z",
  "M1830 1440 L1751 1343 L1651 1052 L1500 928 Q1470 910 1477 960 L1490 971 Q1463 985 1503 1045 Q1450 1001 1477 1084 L1548 1164 Q1563 1280 1495 1261 L1431 1303 Q1504 1406 1594 1440Z",
];
function portrait(c: C, img: HTMLCanvasElement, path: string) {
  c.save();
  c.clip(new Path2D(path));
  c.drawImage(img, 0, 0, 2560, 1440);
  c.restore();
}
function opening(
  c: C,
  f: number,
  img: HTMLCanvasElement | undefined,
  headline: string,
) {
  c.fillStyle = gradient(c, 0, 1440, "#080d32", "#192d7a", "#060b2b");
  c.fillRect(0, 0, 2560, 1440);
  const wide = out(f, 0, 52),
    drift = ease(f, 37, 84),
    pulse = turns.reduce((a, m) => a + Math.exp(-(((f - m[1]) / 2.3) ** 2)), 0);
  const sway = Math.sin(f * 0.23) * 6 * (1 - ease(f, 77, 95));
  const size = 1 + 1.42 * (1 - wide) + 0.013 * drift + 0.027 * ease(f, 82, 120);
  const x = 1280 + 566 * drift;
  light(c, x, 910, 1440, "#3870fe88");
  layer(c, x, 720 + 410 * wide, size, () => {
    c.translate(-1260, -1130);
    if (img) {
      figures.forEach((path, i) => {
        const h = out(f, 2 + i * 3, 24 + i * 3);
        layer(c, 0, (1 - h) * 355, 1, () => {
          c.globalAlpha = i === 0 ? 1 - drift : i === 2 ? 1 - 0.91 * drift : 1;
          if (i < 2) c.filter = "blur(4px)";
          portrait(c, img, path);
          if (i === 4) {
            // Replace the old cube, grip and cords with a continuous shaded hoodie.
            const hood = new Path2D(
              "M735 1440 L864 1052 L965 971 L1070 950 L1110 949 L1239 897 L1411 930 L1481 955 L1660 1048 L1836 1440Z",
            );
            c.save();
            c.clip(hood);
            c.fillStyle = gradient(
              c,
              885,
              550,
              "#264789",
              "#101c53",
              "#060b29",
            );
            c.fillRect(650, 880, 1300, 600);
            light(c, 1260, 920, 490, "#78baffaa");
            c.restore();
            for (const sign of [-1, 1]) {
              const tail = sign < 0 ? 716 : 1828;
              const trail =
                Math.sin((f - 2) * 0.23) * 11 * (1 - ease(f, 80, 102));
              const cord =
                sign < 0
                  ? "M853 965 C750 1072 815 1080 749 1162 Q" +
                    (705 + trail) +
                    " 1210 716 1276"
                  : "M1748 965 Q" + (1835 + trail) + " 1040 1828 1310";
              stroke(c, cord, "#0b1743", 24);
              stroke(c, cord, "#4775ca", 9);
              stroke(c, cord, "#91c6ff", 3);
              const tip = sign < 0 ? 1266 : 1305;
              box(
                c,
                tail - 8,
                tip,
                16,
                52,
                7,
                gradient(c, tip, 52, "#89beff", "#133071"),
              );
            }
            light(
              c,
              1320,
              860,
              360,
              "#91efff" +
                Math.round(85 * pulse)
                  .toString(16)
                  .padStart(2, "0"),
              0.45,
            );
          }
          const [gx, gy] = [
            [318, 623],
            [2165, 655],
            [735, 513],
            [1820, 552],
            [1352, 420],
          ][i];
          const shift = ((f - 4 - i * 5) % 60) / 18;
          if (shift > 0 && shift < 1)
            for (const side of [-1, 1])
              layer(
                c,
                gx + side * (i === 4 ? 111 : 83),
                gy,
                i === 4 ? 1 : 0.75,
                () => {
                  c.beginPath();
                  c.roundRect(-86, -72, 172, 144, 12);
                  c.clip();
                  c.rotate(0.58);
                  c.fillStyle = "#efffff88";
                  c.fillRect(shift * 280 - 140, -160, 12, 320);
                },
                i === 4 ? 0.11 : 0,
              );
        });
      });
    } else {
      light(c, 1260, 1030, 560, "#5587f7aa");
    }
    const cy = img ? 1122 : 880;
    layer(
      c,
      1261 + sway,
      cy,
      img ? 1.04 : 1.65,
      () => {
        light(c, 0, 0, 400, "#399dffaf");
        puzzle(c, f);
        if (f < 80 && !turns.some((turn) => turn[1] === f)) {
          const ctx = scratch(c, 1200, 1200);
          ctx.translate(600, 600);
          ctx.scale(2, 2);
          for (const shutter of [-0.16, 0.16]) {
            ctx.clearRect(-300, -300, 600, 600);
            puzzle(ctx, f + shutter);
            c.globalAlpha = 0.22;
            c.drawImage(ctx.canvas, -300, -300, 600, 600);
          }
        }
      },
      -0.044 + sway * 0.009,
    );
    if (img)
      hands.forEach((p, i) =>
        layer(c, (i ? 1 : -1) * Math.abs(sway) * 0.6, sway, 1, () => {
          portrait(c, img, p);
          light(
            c,
            i ? 1510 : 1000,
            1065,
            150,
            "#b3ffff" +
              Math.round(103 * pulse)
                .toString(16)
                .padStart(2, "0"),
          );
        }),
      );
  });
  const words = headline.split(" "),
    split = Math.ceil(words.length / 2);
  label(c, words.slice(0, split).join(" "), 178, 678, 43, f);
  label(c, words.slice(split).join(" "), 178, 853, 56, f, true);
}
function panels(c: C, f: number, lines: string[]) {
  const pull = ease(f, 6, 78),
    open = out(f, 38, 89);
  c.fillStyle = "#130f17";
  c.fillRect(0, 0, 2560, 1440);
  layer(c, 1280, 720, 1, () => {
    for (let j = 0; j < 35; j++) {
      const phase = j / 35,
        slide = 790 * (1 - pull) + phase * 300;
      c.beginPath();
      c.moveTo(-1800, -450 + slide * 0.27);
      c.bezierCurveTo(
        -500,
        1130 - slide,
        370,
        -645 + slide * 0.3,
        1740,
        -145 + slide * 0.12,
      );
      c.strokeStyle = "rgba(" + (144 + j * 3) + ",119,255,.14)";
      c.lineWidth = 170 - j * 4;
      c.shadowColor = "#995af8";
      c.shadowBlur = 56;
      c.stroke();
    }
  });
  layer(c, 1280, 720 + 350 * (1 - pull), 1 + 0.39 * (1 - pull), () => {
    const stitch = ease(f, 16, 48);
    for (let j = -710; j < 0; j += 45) box(c, -5, j, 10, 25, 5, "#c687de");
    light(c, 0, -700 + stitch * 700, 100, "#ffffff", 1.35);
    for (const i of [0, 1]) {
      if (i && !open) continue;
      const s = i
        ? 1 + 0.037 * Math.sin(ease(f, 49, 95) * Math.PI)
        : 1 - 0.025 * pull;
      layer(c, 0, i ? 184 : -350, s, () => {
        const w = i ? 875 * open : 875;
        if (!i && pull > 0.05) c.filter = "blur(" + pull * 2.6 + "px)";
        c.shadowBlur = 34;
        c.shadowColor = i ? "#f589de70" : "#ae46a851";
        box(
          c,
          -w,
          -182,
          2 * w,
          364,
          Math.min(110, w),
          gradient(c, -182, 364, i ? "#45203f" : "#2e1231", "#301532"),
        );
        c.strokeStyle = i ? "#e588c9" : "#78326d";
        c.lineWidth = 7;
        c.stroke();
        c.clip();
        c.shadowBlur = 0;
        type(
          c,
          i ? "02" : "01",
          -600,
          78,
          '900 219px "Arial Black",Arial',
          i ? "#fffaff" : "#c59ada",
          303,
        );
        type(
          c,
          lines[i],
          195,
          44,
          '500 114px "Segoe UI"',
          i ? "#fff" : "#faf4ff",
          1110,
        );
        if (i) light(c, w, 0, 145, "#ffd6f280", 2);
      });
    }
  });
}
function ladder(c: C, f: number, caption: string, step = "2") {
  const travel = 1 - ease(f, 3, 66),
    impact = Math.sin(ease(f, 55, 83) * Math.PI);
  c.fillStyle = "#10101d";
  c.fillRect(0, 0, 2560, 1440);
  light(c, 2280, 890, 1570, "#284887");
  light(c, 330, 910, 1490, "#3368aa", 0.43);
  const reveal = ease(f, 62, 99);
  c.save();
  c.beginPath();
  c.rect(1470 - 1250 * reveal, 420, 1250 * reveal, 540);
  c.clip();
  type(c, caption, 944, 759, "131px Georgia", "white", 1000);
  c.restore();
  layer(
    c,
    1792 - 246 * travel,
    720,
    1 + 3.2 * travel - 0.06 * impact,
    () => {
      c.transform(1, 0.045, -0.404, 1, 0, -38 + travel * 1670 - 68 * impact);
      const beam = (x: number, y: number, w: number, h: number) => {
        c.shadowColor = "#9160ff";
        c.shadowBlur = 63;
        box(c, x, y, w, h, 3, "#6f9dda");
        c.shadowBlur = 0;
        box(c, x, y, w - 19, h - 14, 2, "#a5f5ff");
      };
      for (let j = -7; j < 4; j++) beam(-270, 285 + j * 592, 548, 79);
      for (const x of [-291, 215]) {
        beam(x, -4300, 78, 7100);
        if (f > 59 && f < 103)
          light(c, x + 23, 900 - (f - 59) * 46, 115, "#ffffff", 3.4);
      }
    },
    0,
  );
  if (f > 32)
    layer(c, 1780, 720 + travel * 1750 - 68 * impact, 1 + 3 * travel, () =>
      type(c, step, 0, 83, '900 240px "Arial Black",Arial', "#ffffff", 210),
    );
}
function wave(c: C, f: number, title: string, stat: string, countdown = false) {
  c.fillStyle = "#050b12";
  c.fillRect(0, 0, 2560, 1440);
  const t = out(f, 6, 92),
    a = ease(f, 0, 70);
  layer(c, 0, 0, 1, () => {
    c.globalAlpha = ease(f, 22, 61);
    type(
      c,
      title,
      1730,
      330 + 100 * (1 - t),
      '600 78px "Segoe UI"',
      "#defaff",
      1180,
    );
    type(
      c,
      countdown && f > 90 ? "09:59" : stat,
      1720,
      740 + 380 * (1 - t),
      '600 442px "Segoe UI"',
      "#82eeeb",
      1050,
    );
  });
  const offset = (1 - a) * 430;
  layer(c, -offset, 0, 1, () => {
    const line =
      "M-200 1120 C140 1025 245 375 674 375 S1285 845 1800 845 S2350 480 2590 80 L3200 -200";
    const p = new Path2D(line + " V1480 H-200Z");
    c.fillStyle = gradient(
      c,
      0,
      1400,
      "#33bccaee",
      "#0d5065f8",
      "#062c40ef",
      "#050b12",
    );
    c.fill(p);
    c.shadowColor = "#4ceafa";
    c.shadowBlur = 22;
    stroke(c, line, "#81f9ff", 6);
    c.shadowBlur = 0;
    const dots = [
      [228, 0],
      [674, 375],
      [1090, 0],
      [1800, 845],
      [2328, 0],
    ];
    // Sample the two cubic segments for the intermediate markers.
    const segments = [
      [
        [-200, 1120],
        [140, 1025],
        [245, 375],
        [674, 375],
      ],
      [
        [674, 375],
        [1103, 375],
        [1285, 845],
        [1800, 845],
      ],
      [
        [1800, 845],
        [2315, 845],
        [2350, 480],
        [2590, 80],
      ],
    ];
    for (const [i, point] of dots.entries()) {
      if (!point[1]) {
        const seg = segments[i / 2];
        const evalAt = (t: number, k: number) =>
          seg.reduce(
            (sum, v, j) =>
              sum + v[k] * [1, 3, 3, 1][j] * t ** j * (1 - t) ** (3 - j),
            0,
          );
        let l = 0,
          h = 1;
        for (let j = 0; j < 16; j++) {
          const m = (l + h) / 2;
          if (evalAt(m, 0) < point[0]) l = m;
          else h = m;
        }
        point[1] = evalAt(l, 1);
      }
      const [x, y] = point,
        q = out(f, i * 12, i * 12 + 21);
      box(c, x, y, 2, (1290 - y) * q, 1, "#b2ffff60");
      light(c, x, y, 1 + 76 * q, "#baffff88");
      box(c, x - 22 * q, y - 22 * q, 44 * q, 44 * q, 22 * q, "#efffff");
    }
  });
}
function desk(c: C, f: number, brand: string, action: string, button: string) {
  const lift = ease(f, 6, 83),
    rise = ease(f, 0, 100);
  const angle = lift * 1.61 + 0.105 * Math.sin(ease(f, 54, 104) * Math.PI);
  c.fillStyle = "#010503";
  c.fillRect(0, 0, 2560, 1440);
  light(c, 1910, 715, 1020, "#286348");
  const horizon = 520 + 405 * rise;
  box(
    c,
    0,
    horizon,
    2560,
    1440,
    0,
    gradient(c, horizon, 530, "#0e281b", "#1f4d32", "#040b08"),
  );
  light(c, 1900, 1190, 1150, "#d8ffd9", 0.28);
  layer(c, 1290, 1020 + 70 * (1 - rise), 1 + 0.53 * (1 - rise), () => {
    light(c, 0, 300, 927, "#000000", 0.19);
    const depth = 68 + 245 * rise;
    layer(c, 0, 0, 1, () => {
      c.scale(1, depth / 313);
      const base =
        "M-530 0 H530 L654 255 Q685 308 615 308 H-610 Q-682 308 -650 255Z";
      c.fillStyle = gradient(c, 0, 320, "#285541", "#579773", "#234c37");
      c.fill(new Path2D(base));
      stroke(c, base, "#99e4b8", 7);
      for (let j = 0; j < 5; j++)
        for (let k = 0; k < 14; k++) {
          const w = 67 + j * 2;
          box(c, (k - 7) * w, 25 + j * 31, w - 5, 23, 7, "#06130e");
          box(c, (k - 7) * w + 4, 27 + j * 31, w - 14, 13, 6, "#37684d");
        }
      box(c, -218, 186, 436, 102, 14, "#183629");
      c.strokeStyle = "#10251b";
      c.lineWidth = 4;
      c.stroke();
    });
    box(c, -425, -12, 850, 24, 9, "#07140c");
    const topY = depth * Math.cos(angle) - 745 * Math.sin(angle),
      k = 1 + 0.19 * Math.cos(angle);
    // Project horizontal strips of a single hinged lid, including the display.
    const d = scratch(c, 1100, 780);
    const screen = d.canvas;
    box(
      d,
      0,
      0,
      1100,
      780,
      40,
      gradient(d, 0, 780, "#90dfb0", "#1c392b", "#275941"),
    );
    box(d, 9, 8, 1082, 766, 35, "#163326");
    if (topY < 0) {
      box(d, 43, 45, 1014, 687, 16, "#010503");
      light(d, 564, 408, 440, "#0c472e", 0.78);
      const reveal = out(f, 50, 96);
      d.save();
      d.beginPath();
      d.rect(130, 104, 849 * reveal, 305);
      d.clip();
      type(
        d,
        brand,
        550,
        390,
        'italic bold 200px "Monotype Corsiva","Brush Script MT",Georgia',
        "#fffbe6",
        780,
      );
      d.restore();
      const landing = ease(f, 91, 93) - ease(f, 93, 98);
      for (let i = 0; i < 7; i++) {
        const prog = out(f, 74 + i * 2, 94 + i * 2);
        d.save();
        d.translate(550, 462 + (1 - prog) * 136);
        d.scale(1, 1 - 0.1 * landing);
        d.beginPath();
        d.rect(-418, -49 + i * 16, 836, 16.3);
        d.clip();
        d.globalAlpha = prog;
        type(d, action, 0, 62, '900 149px "Consolas"', "#22da89", 815);
        d.restore();
      }
      d.globalAlpha = ease(f, 101, 118);
      box(d, 418, 572, 264, 53, 27, "#083424");
      d.strokeStyle = "#b4f1c5";
      d.lineWidth = 2;
      d.stroke();
      type(d, button, 550, 608, "26px Arial", "#f0fff4", 205);
      const r = Math.sin(ease(f, 106, 135) * Math.PI);
      if (r)
        layer(d, 90, 80, r, () => {
          d.fillStyle = "white";
          d.fill(
            new Path2D("M0 -46 Q2 -2 40 0 Q2 2 0 46 Q-2 2 -40 0 Q-2 -2 0 -46Z"),
          );
        });
    }
    light(d, 969, 90 + lift * 630, 353, "#95ffc74d");
    if (Math.abs(topY) > 2)
      for (let j = 0; j < 390; j++) {
        const u = j / 390,
          w = (1080 * k) / (1 + (k - 1) * u),
          y = (topY * (1 - u)) / (1 + (k - 1) * u);
        const next = (topY * (1 - u - 1 / 390)) / (1 + (k - 1) * (u + 1 / 390));
        c.drawImage(
          screen,
          0,
          j * 2,
          1100,
          2,
          -w / 2,
          Math.min(y, next),
          w,
          Math.abs(y - next) + 0.85,
        );
      }
  });
  layer(c, 2240, 830, 1, () => {
    const g = c.createLinearGradient(-100, 0, 100, 0);
    ["#98eaca", "#16422b", "#000", "#0b2216", "#010503"].forEach((v, j) =>
      g.addColorStop(j / 4, v),
    );
    box(c, -107, 0, 214, 500, 42, g);
    for (const y of [0, 481]) {
      c.beginPath();
      c.ellipse(0, y, 91, 23, 0, 0, 7);
      c.lineWidth = 6;
      c.strokeStyle = "#acffda";
      c.stroke();
    }
    c.fillStyle = "#c2ff12";
    c.fill(
      new Path2D("M51 58 L-73 287 L-19 280 L-85 430 L90 212 L34 222 L99 58Z"),
    );
    light(c, -69, 50 + lift * 364, 110, "#dcffdf63", 0.43);
  });
  layer(c, 1960, 290, 1, () => {
    stroke(
      c,
      "M110 -230 L385 -122 L770 181 M395 -145 L770 142 M710 157 L504 688",
      "#234336",
      33,
    );
    layer(
      c,
      0,
      0,
      1,
      () => {
        box(c, -86, -446, 168, 285, 38, "#193222");
        const dome = new Path2D("M-213 0 Q-193 -263 0 -265 Q191 -265 213 0Z");
        c.fillStyle = gradient(c, -260, 230, "#527c62", "#102818", "#030907");
        c.fill(dome);
        c.beginPath();
        c.ellipse(0, 0, 212, 53, 0, 0, 7);
        c.fillStyle = "#c6ffd5";
        c.fill();
        light(c, 0, 23, 448, "#bdffd52e");
      },
      0.61,
    );
  });
}

function paintShot(
  c: C,
  shot: Board["shots"][number],
  u: number,
  portrait?: HTMLCanvasElement,
) {
  const { visual, title, rows, accent, background } = shot;
  const f = 1 + 119 * u;
  if (visual === "flow" || visual === "type") {
    c.fillStyle = background;
    c.fillRect(0, 0, 2560, 1440);
    const flow = visual === "flow";
    const enter = out(f, 0, 38);
    light(c, 650 + 1280 * u, flow ? 865 : 1090, 1470, accent + "42", 0.48);
    c.save();
    c.globalAlpha = enter;
    type(
      c,
      title,
      1280,
      (flow ? 432 : 710) + 110 * (1 - enter),
      flow ? '600 145px "Segoe UI"' : "italic 215px Georgia",
      "#ffffff",
      2200,
    );
    c.restore();
    if (flow) {
      const distance = 1940 / rows.length;
      for (const [j, row] of rows.entries()) {
        const x = 1280 + distance * (j - (rows.length - 1) / 2);
        const p = out(f, 15 + j * 21, 41 + j * 21);
        if (j) {
          const head = x - distance + distance * ease(f, j * 21, j * 21 + 22);
          stroke(c, "M" + (x - distance) + " 833 H" + head, accent, 5);
          light(c, head, 833, 105, accent + "cf");
        }
        if (!p) continue;
        layer(c, x, 833, p, () => {
          light(c, 0, 0, 189, accent + "72");
          box(c, -99, -99, 198, 198, 99, background);
          c.strokeStyle = accent;
          c.lineWidth = 5;
          c.stroke();
          type(
            c,
            String(j + 1).padStart(2, "0"),
            0,
            34,
            '600 95px "Segoe UI"',
            accent,
            155,
          );
          type(c, row, 0, 262, '500 80px "Segoe UI"', "#fff", distance - 50);
        });
      }
    } else {
      const line = out(f, 13, 62) * 750;
      box(c, 1280 - line, 810, 2 * line, 5, 2, accent);
      light(c, 1280 + line, 810, 130, accent + "88");
      c.globalAlpha = ease(f, 24, 62);
      type(c, rows[0] ?? "", 1280, 995, '500 88px "Segoe UI"', accent, 2010);
    }
    return;
  }
  if (visual === "puzzle") opening(c, f, portrait, title);
  else if (visual === "graph") wave(c, f, title, rows[0]);
  else if (visual === "ladder") ladder(c, f, title, rows[0] ?? "");
  else if (visual === "laptop")
    desk(c, 1 + 149 * u, title, rows[0], rows[1] ?? "");
  else {
    panels(c, f, rows);
    c.globalAlpha = ease(f, 50, 80);
    type(c, title, 1280, 1260, '500 75px "Segoe UI"', "#fff", 1780);
    c.globalAlpha = 1;
  }
  // Tint the light and shadow separately while keeping white type legible.
  if (visual !== "puzzle") {
    c.globalCompositeOperation = "color";
    c.fillStyle = gradient(c, 0, 1440, background, accent, accent, background);
    c.globalAlpha = 0.84;
    c.fillRect(0, 0, 2560, 1440);
  }
}

export function drawIllustrated(
  c: C,
  reel: Reel,
  i: number,
  total: number,
  loop: boolean,
) {
  const { width, height } = c.canvas;
  const n = reel.shots.length;
  const index = loop && i === total - 1 ? 0 : i;
  if (reel.treatment === "directed") {
    const time = index / total;
    const times = shotTimes(reel.shots);
    const k = times.findIndex((s) => s.end > time);
    const shot = reel.shots[k],
      { start, end } = times[k];
    const u = (time - start) / (end - start);
    if (shot.visual === "drawing" && shot.art) {
      drawScene(c, { scene: shot.art }, u, false);
      return;
    }
    c.save();
    c.scale(width / 2560, height / 1440);
    paintShot(c, shot, u, reel.portrait);
    c.restore();
    return;
  }
  if (reel.treatment === "opener") {
    c.save();
    c.scale(width / 2560, height / 1440);
    opening(c, 1 + (index * 120) / total, reel.portrait, reel.shots[0].title);
    c.restore();
    return;
  }
  const time = (index * (4 * n + 1)) / total;
  const k = Math.min(n - 1, Math.floor(time / 4));
  const local = time - 4 * k,
    final = k === n - 1;
  const f = 1 + local * 30;
  const shot = reel.shots[k];
  c.save();
  c.scale(width / 2560, height / 1440);
  if (k === 0) opening(c, f, reel.portrait, shot.title);
  else if (final)
    desk(c, f, reel.brand || shot.title, shot.rows[0], shot.rows[1]);
  else if (shot.view === "calendar")
    wave(c, f, shot.title, shot.rows[0], shot.rows[0] === "10:00");
  else if (shot.view === "checklist") ladder(c, f, shot.title);
  else {
    panels(c, f, shot.rows);
    c.globalAlpha = ease(f, 50, 80);
    type(c, shot.title, 1280, 1260, '500 75px "Segoe UI"', "#f8d9fc", 1780);
    c.globalAlpha = 1;
  }
  // A light traveling with the cut bridges the two focal planes.
  if ((k > 0 && f < 11) || (loop && final && f > 139)) {
    const u = (f < 11 ? f - 1 : f - 139) / 11;
    const edge = 2560 * (1 - ease(u, 0, 1));
    const g = c.createLinearGradient(edge - 700, 0, edge + 700, 0);
    g.addColorStop(0, "#98cfff00");
    g.addColorStop(0.5, "#b0dbff90");
    g.addColorStop(1, "#dcffff00");
    c.globalAlpha = Math.sin(Math.PI * sat(u));
    c.fillStyle = g;
    c.fillRect(0, 0, 2560, 1440);
  }
  c.restore();
}
