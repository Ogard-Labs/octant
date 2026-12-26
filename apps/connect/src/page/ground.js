/*
 * The Octant mark behind the page, printed as on octant.sh: square cells, a
 * bright edge that shades from the accent to purple, and dust around it. Here
 * it is one still picture, since the page is there to be read.
 */
const CELL = 3;
const BLADE = [
  [-4.42, -20.93],
  [39.66, -21.13],
  [14.59, -42.86],
];
/** The mark's outer edge, in the units the blade is given in. */
const RADIUS = 45;

const SIDES = BLADE.map(([ax, ay], at) => {
  const [bx, by] = BLADE[(at + 1) % BLADE.length];
  const length = Math.hypot(bx - ax, by - ay);
  return { ax, ay, dx: (bx - ax) / length, dy: (by - ay) / length };
});
const TURNS = Array.from({ length: 8 }, (_, at) => [
  Math.cos((-at * Math.PI) / 4),
  Math.sin((-at * Math.PI) / 4),
]);

/** The same grain for the same cell every time. */
function grain(x, y) {
  let mixed = (x * 374761393 + y * 668265263) | 0;
  mixed = ((mixed ^ (mixed >>> 13)) * 1274126177) | 0;
  return ((mixed ^ (mixed >>> 16)) >>> 0) / 4294967295;
}

/** How far inside the nearest blade a point is; negative outside. */
function depthAt(x, y) {
  // The mark leans, so a point is stood upright before it is measured.
  const px = (1.0067 * x + 0.1278 * y) / 1.0514;
  const py = (0.0134 * x + 1.0461 * y) / 1.0514;
  let deepest = -Infinity;
  for (const [cos, sin] of TURNS) {
    const qx = px * cos - py * sin;
    const qy = px * sin + py * cos;
    const inside = Math.min(...SIDES.map(({ ax, ay, dx, dy }) => (qx - ax) * dy - (qy - ay) * dx));
    deepest = Math.max(deepest, inside);
  }
  return deepest;
}

const colour = (styles, name) => {
  const hex = Number.parseInt(styles.getPropertyValue(name).trim().slice(1), 16);
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
};

function draw(canvas) {
  const wide = Math.ceil(canvas.clientWidth / CELL);
  const high = Math.ceil(canvas.clientHeight / CELL);
  if (wide === 0 || high === 0) return;
  canvas.width = wide;
  canvas.height = high;
  const context = canvas.getContext("2d");
  const picture = context.createImageData(wide, high);
  const styles = getComputedStyle(document.documentElement);
  const [edge, deep, ink] = ["--accent", "--purple", "--ink"].map((name) => colour(styles, name));
  // It rises out of the lower right corner, with the opening just past it.
  const radius = Math.min(Math.max(0.36 * wide, 110), 0.8 * high);
  const unit = radius / RADIUS;
  for (let y = 0; y < high; y += 1) {
    for (let x = 0; x < wide; x += 1) {
      const depth =
        depthAt((x - wide + 0.1 * radius) / unit, (y - high - 0.04 * radius) / unit) * unit * CELL;
      const [chance, tone] = [grain(x * 3 + 11, y * 5 - 7), grain(x - 19, y * 7 + 3)];
      const at = (y * wide + x) * 4;
      if (depth >= 0) {
        if (0.22 + 0.74 * Math.exp(-depth / 9) <= chance) continue;
        const inward = Math.min(1, depth / 16);
        for (const channel of [0, 1, 2]) {
          const mixed = edge[channel] + (deep[channel] - edge[channel]) * inward;
          picture.data[at + channel] = mixed * (0.72 + 0.28 * tone);
        }
        picture.data[at + 3] = 255;
      } else if (chance < 0.2 * Math.exp(depth / 18) + 0.008 * Math.exp(depth / 110)) {
        picture.data.set([...ink, 110 + 110 * tone], at);
      } else if (tone > 0.9995) {
        picture.data.set([...ink, 70], at);
      }
    }
  }
  context.putImageData(picture, 0, 0);
}

export function showGround(canvas) {
  let settles;
  const again = () => {
    clearTimeout(settles);
    settles = setTimeout(() => draw(canvas), 140);
  };
  draw(canvas);
  addEventListener("resize", again);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", again);
}
