import { vec3 } from "gl-matrix";

// Positive-axis, right-handed quarter turns. Positions and local bases always
// snap back to the integer lattice at a catch, including centre slices.
export const turns = [
  [-1, 12, 1, 0, 1],
  [12, 21, 2, 1, -1],
  [21, 32, 0, 1, 1],
  [32, 46, 1, 1, -1],
  [46, 54, 2, 0, 1],
  [54, 65, 0, 0, -1],
  [65, 80, 2, 1, 1],
] as const;
type Turn = (typeof turns)[number];
const unit = (i: number) => vec3.fromValues(+(i === 0), +(i === 1), +(i === 2));
const zero = vec3.create();
function solved() {
  return Array.from({ length: 27 }, (_, id) => {
    const home = vec3.fromValues(
      (id % 3) - 1,
      (Math.floor(id / 3) % 3) - 1,
      Math.floor(id / 9) - 1,
    );
    return { home, pos: vec3.clone(home), basis: [unit(0), unit(1), unit(2)] };
  });
}
function twist(
  cubes: ReturnType<typeof solved>,
  [, , axis, slice, sign]: Turn,
  amount: number,
) {
  const rotate = [vec3.rotateX, vec3.rotateY, vec3.rotateZ][axis];
  for (const cube of cubes)
    if (cube.pos[axis] === slice) {
      for (const v of [cube.pos, ...cube.basis]) {
        rotate(v, v, zero, (amount * sign * Math.PI) / 2);
        if (Math.abs(amount) === 1) vec3.round(v, v);
      }
    }
}
export function puzzleAt(frame: number) {
  const cubes = solved();
  for (const move of [...turns].reverse()) twist(cubes, move, -1);
  for (const move of turns) {
    const [a, b] = move;
    if (frame <= a) break;
    const t = Math.min(1, (frame - a) / (b - a));
    twist(cubes, move, t * t * (3 - 2 * t));
  }
  return cubes;
}
const colors = [
  ["#ff831c", "#ff3556"],
  ["#16d897", "#2681ff"],
  ["#ffcb23", "#dffaff"],
];
export function puzzle(c: CanvasRenderingContext2D, frame: number) {
  // Reflect the camera horizontally to show +Y on screen left and +X on right.
  const forward = vec3.normalize(vec3.create(), [0.85, 1, 0.51]);
  const right = vec3.normalize(vec3.create(), [1, -0.85, 0]);
  const down = vec3.cross(vec3.create(), right, forward);
  vec3.negate(down, down);
  function project(v: vec3) {
    const depth = vec3.dot(v, forward),
      k = (116 * 11) / (11 - depth);
    return { x: k * vec3.dot(v, right), y: k * vec3.dot(v, down), depth };
  }
  const faces = [];
  for (const { home, pos, basis } of puzzleAt(frame)) {
    for (let i = 0; i < 3; i++)
      for (const side of [-1, 1]) {
        const n = vec3.scale(vec3.create(), basis[i], side);
        const center = vec3.scaleAndAdd(vec3.create(), pos, n, 0.494);
        if (vec3.dot(n, forward) * 11 <= vec3.dot(n, center)) continue;
        const corners = (r: number) =>
          [
            [-r, -r],
            [r, -r],
            [r, r],
            [-r, r],
          ].map(([x, y]) => {
            const q = vec3.scaleAndAdd(
              vec3.create(),
              center,
              basis[(i + 1) % 3],
              x,
            );
            return project(vec3.scaleAndAdd(q, q, basis[(i + 2) % 3], y));
          });
        faces.push({
          mid: project(center),
          edge: corners(0.5),
          panel: corners(0.454),
          color: home[i] === side ? colors[i][+(side > 0)] : null,
        });
      }
  }
  function path(points: ReturnType<typeof project>[], r: number) {
    c.beginPath();
    points.forEach((p, j) => {
      const a = points[(j + 3) % 4],
        b = points[(j + 1) % 4];
      const x = p.x + (a.x - p.x) * r,
        y = p.y + (a.y - p.y) * r;
      if (j === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
      c.quadraticCurveTo(
        p.x,
        p.y,
        p.x + (b.x - p.x) * r,
        p.y + (b.y - p.y) * r,
      );
    });
    c.closePath();
  }
  for (const { mid, edge, panel, color } of faces.sort(
    (a, b) => a.mid.depth - b.mid.depth,
  )) {
    path(edge, 0.035);
    c.fillStyle = "#0c2044";
    c.fill();
    c.strokeStyle = "#203c69";
    c.lineWidth = 1.1;
    c.stroke();
    if (!color) continue;
    path(panel, 0.095);
    c.fillStyle = color;
    c.fill();
    const glow = c.createRadialGradient(mid.x, mid.y, 0, mid.x, mid.y, 73);
    glow.addColorStop(0, "#ffffff66");
    glow.addColorStop(0.62, "#ffffff07");
    glow.addColorStop(1, "#06134266");
    c.fillStyle = glow;
    c.fill();
    c.lineWidth = 1.7;
    c.strokeStyle = "#e0fbffad";
    c.stroke();
  }
}
