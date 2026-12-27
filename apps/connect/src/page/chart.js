const SVG = "http://www.w3.org/2000/svg";
const LEFT = 64;
const BOTTOM = 24;
const TOP = 8;
const GAP = 2;
const WIDEST = 24;

const draw = (tag, attributes, text) => {
  const element = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  if (text !== undefined) element.textContent = text;
  return element;
};

/** The next round number that `most` fits under, in halves that are round too. */
function roundUp(most) {
  const power = 10 ** Math.floor(Math.log10(Math.max(most, 1)));
  return [1, 2, 4, 6, 10].map((step) => step * power).find((round) => round >= most);
}

/** A column that is round at its top and stands flat on the line. */
function column(x, y, wide, high) {
  const round = Math.min(4, wide / 2, high);
  return `M${x} ${y + high}v${round - high}q0 ${-round} ${round} ${-round}h${wide - 2 * round}q${round} 0 ${round} ${round}v${high - round}z`;
}

/**
 * Columns over time in `box`. What comes back draws them: the points, the least
 * the line at the top stands for, and what a value and a time are called.
 * Pointing at a column or moving to it with the arrow keys says what it is.
 */
export function makeChart(box) {
  const tip = document.createElement("div");
  tip.className = "tip";
  tip.hidden = true;
  let shown;
  let pointed;
  let columns = [];

  const point = (index) => {
    pointed = columns[index] === undefined ? undefined : index;
    const svg = box.querySelector("svg");
    svg?.toggleAttribute("data-on", pointed !== undefined);
    for (const [at, { bar }] of columns.entries()) bar?.toggleAttribute("data-on", at === pointed);
    tip.hidden = pointed === undefined;
    if (pointed === undefined) return;
    const { middle, point: held } = columns[pointed];
    const value = document.createElement("b");
    value.textContent = held.value === undefined ? "Not running yet" : shown.tell(held.value);
    tip.replaceChildren(value, shown.span(held.at));
    const most = box.clientWidth - tip.offsetWidth;
    tip.style.left = `${Math.max(0, Math.min(most, middle - tip.offsetWidth / 2))}px`;
    svg?.setAttribute("aria-valuetext", `${shown.span(held.at)}: ${value.textContent}`);
    svg?.setAttribute("aria-valuenow", String(pointed));
  };

  const show = (next = shown) => {
    shown = next;
    if (shown === undefined || box.clientWidth === 0) return;
    const { hour, least, name, points, say } = shown;
    const [wide, high] = [box.clientWidth, box.clientHeight];
    const top = roundUp(Math.max(least, ...points.map(({ value }) => value ?? 0)));
    const floor = high - BOTTOM;
    const band = (wide - LEFT) / points.length;
    const thick = Math.min(WIDEST, Math.max(1, band - GAP));
    const height = (value) => (value / top) * (floor - TOP);
    const svg = draw("svg", {
      viewBox: `0 0 ${wide} ${high}`,
      role: "slider",
      tabindex: 0,
      "aria-label": `${name}, the last 24 hours`,
      "aria-valuemin": 0,
      "aria-valuemax": points.length - 1,
      "aria-valuenow": points.length - 1,
      "aria-valuetext": "Use the arrow keys to read each half hour",
    });
    for (const value of top === 1 ? [0, 1] : [0, top / 2, top]) {
      const y = Math.round(floor - height(value)) + 0.5;
      svg.append(
        draw("line", { x1: LEFT, x2: wide, y1: y, y2: y }),
        draw("text", { x: LEFT - 12, y: y + 4, "text-anchor": "end" }, say(value)),
      );
    }
    columns = points.map((held, index) => {
      const x = LEFT + index * band;
      const middle = x + band / 2;
      const words = hour(held.at);
      if (words !== undefined && middle < wide - 16) {
        svg.append(draw("text", { x: middle, y: high - 4, "text-anchor": "middle" }, words));
      }
      if (!held.value) return { middle, point: held };
      const tall = Math.max(2, height(held.value));
      const bar = draw("path", {
        class: "bar",
        d: column(x + (band - thick) / 2, floor - tall, thick, tall),
      });
      svg.append(bar);
      return { bar, middle, point: held };
    });
    const isFocused = box.contains(document.activeElement);
    svg.onpointermove = ({ clientX }) =>
      point(Math.floor((clientX - box.getBoundingClientRect().left - LEFT) / band));
    svg.onpointerleave = () => point(undefined);
    svg.onblur = () => point(undefined);
    svg.onkeydown = (event) => {
      const last = columns.length - 1;
      const to = {
        ArrowLeft: Math.max(0, (pointed ?? columns.length) - 1),
        ArrowRight: Math.min(last, (pointed ?? last) + 1),
        Home: 0,
        End: last,
      }[event.key];
      if (to === undefined) return;
      event.preventDefault();
      point(to);
    };
    const before = pointed;
    box.replaceChildren(svg, tip);
    if (isFocused) svg.focus({ preventScroll: true });
    point(before);
  };

  new ResizeObserver(() => show()).observe(box);
  return show;
}
