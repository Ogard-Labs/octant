// Drawings the family lacks, made to stand beside it: the same 16-unit box, a
// 1.5-unit line whose edges fall on whole pixels, round ends. Name a new one
// in DESIGN.md Icons.
import type { IconDrawing } from "./makeIcon";

// The three panels, each a window with its panel solid, so the side reads at a glance.
export const panelLeft16: IconDrawing = {
  box: 16,
  evenOdd: true,
  fill: "M13.5 2h-11A1.5 1.5 0 0 0 1 3.5v9A1.5 1.5 0 0 0 2.5 14h11a1.5 1.5 0 0 0 1.5-1.5v-9A1.5 1.5 0 0 0 13.5 2Zm0 1.5v9H7v-9Z",
};
// The same window with the panel empty: the sidebar is away and this brings it back.
export const panelLeftOpen16: IconDrawing = {
  box: 16,
  evenOdd: true,
  fill: "M13.5 2h-11A1.5 1.5 0 0 0 1 3.5v9A1.5 1.5 0 0 0 2.5 14h11a1.5 1.5 0 0 0 1.5-1.5v-9A1.5 1.5 0 0 0 13.5 2ZM2.5 3.5h3v9h-3ZM7 3.5h6.5v9H7Z",
};
export const panelRight16: IconDrawing = {
  box: 16,
  evenOdd: true,
  fill: "M2.5 2h11A1.5 1.5 0 0 1 15 3.5v9a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 1 12.5v-9A1.5 1.5 0 0 1 2.5 2ZM2.5 3.5v9H9v-9Z",
};
export const panelBottom16: IconDrawing = {
  box: 16,
  evenOdd: true,
  fill: "M2.5 2h11A1.5 1.5 0 0 1 15 3.5v9a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 1 12.5v-9A1.5 1.5 0 0 1 2.5 2Zm0 1.5V9h11V3.5Z",
};
// An agent: a head, not another product's mascot.
export const bot16: IconDrawing = {
  box: 16,
  line: "M8 1.75v2.5M3.75 4.75h8.5a1.5 1.5 0 0 1 1.5 1.5v5.5a1.5 1.5 0 0 1-1.5 1.5h-8.5a1.5 1.5 0 0 1-1.5-1.5v-5.5a1.5 1.5 0 0 1 1.5-1.5ZM.75 8v2M15.25 8v2M5.75 8v2M10.25 8v2",
};
export const bot24: IconDrawing = {
  box: 24,
  line: "M12 2.75v4M5.25 7.25h13.5a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2H5.25a2 2 0 0 1-2-2v-8.5a2 2 0 0 1 2-2ZM.75 12v3M23.25 12v3M8.75 12v3M15.25 12v3",
};
// A camera as an outline: the family's own is solid, and stood out among
// outlined marks. A drawing in fills, so a design can take its paths.
export const camera16: IconDrawing = {
  box: 16,
  evenOdd: true,
  fill: "M5.5 2h5l1.25 1.5h1.75A1.5 1.5 0 0 1 15 5v7.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 1 12.5V5a1.5 1.5 0 0 1 1.5-1.5h1.75ZM6.2 3.5 4.95 5H2.5v7.5h11V5h-2.45L9.8 3.5ZM8 5.75a2.75 2.75 0 1 1 0 5.5 2.75 2.75 0 0 1 0-5.5Zm0 1.5a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5Z",
};
// Navigator: a solid head with a ball on its antenna, so it stands apart from
// an agent's outlined one. Whole pixels throughout.
export const navigatorBot16: IconDrawing = {
  box: 16,
  evenOdd: true,
  fill: "M8 0a2 2 0 0 1 1 3.73V5h2.5A2.5 2.5 0 0 1 14 7.5V8h1a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-1v.5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 12.5V12H1a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1h1v-.5A2.5 2.5 0 0 1 4.5 5H7V3.73A2 2 0 0 1 8 0ZM4 9v2a1 1 0 0 0 2 0V9a1 1 0 0 0-2 0ZM10 9v2a1 1 0 0 0 2 0V9a1 1 0 0 0-2 0Z",
};
export const braces16: IconDrawing = {
  box: 16,
  line: "M6.25 2.25H5.5a1.75 1.75 0 0 0-1.75 1.75v2.25A1.75 1.75 0 0 1 2 8a1.75 1.75 0 0 1 1.75 1.75V12a1.75 1.75 0 0 0 1.75 1.75h.75M9.75 2.25h.75a1.75 1.75 0 0 1 1.75 1.75v2.25A1.75 1.75 0 0 0 14 8a1.75 1.75 0 0 0-1.75 1.75V12a1.75 1.75 0 0 1-1.75 1.75h-.75",
};
// Two pages standing side by side.
export const columnsTwo16: IconDrawing = {
  box: 16,
  line: "M2.75 1.75h2.5a1 1 0 0 1 1 1v10.5a1 1 0 0 1-1 1h-2.5a1 1 0 0 1-1-1V2.75a1 1 0 0 1 1-1ZM10.75 1.75h2.5a1 1 0 0 1 1 1v10.5a1 1 0 0 1-1 1h-2.5a1 1 0 0 1-1-1V2.75a1 1 0 0 1 1-1Z",
};
export const chevronsUpDown16: IconDrawing = {
  box: 16,
  line: "M4.75 6.25 8 3l3.25 3.25M4.75 9.75 8 13l3.25-3.25",
};
export const circlePause12: IconDrawing = {
  box: 12,
  line: "M6 .75a5.25 5.25 0 1 0 0 10.5A5.25 5.25 0 0 0 6 .75ZM4.75 4.25v3.5M7.25 4.25v3.5",
};
export const circlePause16: IconDrawing = {
  box: 16,
  line: "M8 .75a7.25 7.25 0 1 0 0 14.5A7.25 7.25 0 0 0 8 .75ZM6.25 5.5v5M9.75 5.5v5",
};
export const compass16: IconDrawing = {
  box: 16,
  line: "M8 .75a7.25 7.25 0 1 0 0 14.5A7.25 7.25 0 0 0 8 .75ZM11 5 9.25 9.25 5 11l1.75-4.25Z",
};
// The family's page with two lines of text on it.
export const fileText16: IconDrawing = {
  box: 16,
  fill: "M2 1.75C2 .784 2.784 0 3.75 0h6.586c.464 0 .909.184 1.237.513l2.914 2.914c.329.328.513.773.513 1.237v9.586A1.75 1.75 0 0 1 13.25 16h-9.5A1.75 1.75 0 0 1 2 14.25Zm1.75-.25a.25.25 0 0 0-.25.25v12.5c0 .138.112.25.25.25h9.5a.25.25 0 0 0 .25-.25V6h-2.75A1.75 1.75 0 0 1 9 4.25V1.5Zm6.75.062V4.25c0 .138.112.25.25.25h2.688l-.011-.013-2.914-2.914-.013-.011ZM5.25 8.75A.75.75 0 0 1 6 8h5a.75.75 0 0 1 0 1.5H6a.75.75 0 0 1-.75-.75ZM5.25 11.75A.75.75 0 0 1 6 11h5a.75.75 0 0 1 0 1.5H6a.75.75 0 0 1-.75-.75Z",
};
// The family draws an open folder solid only.
export const folderOpen16: IconDrawing = {
  box: 16,
  line: "M1.75 12V3.75a1 1 0 0 1 1-1h2.75a1 1 0 0 1 .8.4l.9 1.2a1 1 0 0 0 .8.4h4.25a1 1 0 0 1 1 1V6.75M1.9 12.6l1.8-5.1a1.1 1.1 0 0 1 1.05-.75h9.25a1 1 0 0 1 .95 1.33l-1.45 4.35a1.2 1.2 0 0 1-1.14.82H2.75a.9.9 0 0 1-.85-.65Z",
};
// The family's folder with its plus in it.
export const folderPlus16: IconDrawing = {
  box: 16,
  fill: "M0 2.75C0 1.784.784 1 1.75 1H5c.55 0 1.07.26 1.4.7l.9 1.2a.25.25 0 0 0 .2.1h6.75c.966 0 1.75.784 1.75 1.75v8.5A1.75 1.75 0 0 1 14.25 15H1.75A1.75 1.75 0 0 1 0 13.25Zm1.75-.25a.25.25 0 0 0-.25.25v10.5c0 .138.112.25.25.25h12.5a.25.25 0 0 0 .25-.25v-8.5a.25.25 0 0 0-.25-.25H7.5c-.55 0-1.07-.26-1.4-.7l-.9-1.2a.25.25 0 0 0-.2-.1Z",
  line: "M8 6.75v4.5M5.75 9h4.5",
};
export const folderPlus24: IconDrawing = {
  box: 24,
  fill: "M2 4.75C2 3.784 2.784 3 3.75 3h4.971c.58 0 1.12.286 1.447.765l1.404 2.063c.046.069.124.11.207.11h8.471c.966 0 1.75.783 1.75 1.75V19.25A1.75 1.75 0 0 1 20.25 21H3.75A1.75 1.75 0 0 1 2 19.25Zm1.75-.25a.25.25 0 0 0-.25.25v14.5c0 .138.112.25.25.25h16.5a.25.25 0 0 0 .25-.25V7.687a.25.25 0 0 0-.25-.25h-8.471a1.75 1.75 0 0 1-1.447-.765L8.928 4.61a.252.252 0 0 0-.208-.11Z",
  line: "M12 10v6M9 13h6",
};
// The family's reply arrow, turned to face the other way.
export const forward16: IconDrawing = {
  box: 16,
  fill: "M9.22 1.97a0.75 0.75 0 0 0 0 1.06L12.19 6h-6.44A4.75 4.75 0 0 0 1 10.75v2.5a0.75 0.75 0 0 0 1.5 0v-2.5a3.25 3.25 0 0 1 3.25 -3.25H12.19l-2.97 2.97a0.749 0.749 0 0 0 0.326 1.275a0.749 0.749 0 0 0 0.734 -0.215L14.53 7.28a0.75 0.75 0 0 0 0 -1.06l-4.25 -4.25a0.75 0.75 0 0 0 -1.06 0Z",
};
// Several pictures; one is the family's own image.
export const images16: IconDrawing = {
  box: 16,
  line: "M5.25 1.75h7.5a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-7.5a1.5 1.5 0 0 1-1.5-1.5v-6a1.5 1.5 0 0 1 1.5-1.5ZM.75 5.25v6.5a2.5 2.5 0 0 0 2.5 2.5h8M4.25 9.25 7 6.5l4.25 4.25",
};
export const images24: IconDrawing = {
  box: 24,
  line: "M8.25 2.75h11a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM2.75 7.25v10.5a3.5 3.5 0 0 0 3.5 3.5h11.5M6.75 13.75l3.75-3.75 5.5 5.5",
};
export const listTree16: IconDrawing = {
  box: 16,
  line: "M1.75 2.75h5M3.75 2.75v8.5a1.5 1.5 0 0 0 1.5 1.5h1.5M3.75 7.75h3M9.25 7.75h5M9.25 12.75h5",
};
// Three quarters of a ring; the caller turns it.
export const mic16: IconDrawing = {
  box: 16,
  line: "M8 1.25A2.25 2.25 0 0 1 10.25 3.5v4a2.25 2.25 0 0 1-4.5 0v-4A2.25 2.25 0 0 1 8 1.25ZM3.25 7.5a4.75 4.75 0 0 0 9.5 0M8 12.25v2.5",
};
// A keyboard: the family has only the prompt a terminal shows.
export const keyboard16: IconDrawing = {
  box: 16,
  line: "M2.75 3.25h10.5a1.5 1.5 0 0 1 1.5 1.5v6.5a1.5 1.5 0 0 1-1.5 1.5H2.75a1.5 1.5 0 0 1-1.5-1.5v-6.5a1.5 1.5 0 0 1 1.5-1.5ZM4.75 6.75h.01M8 6.75h.01M11.25 6.75h.01M5.75 9.75h4.5",
};
export const move16: IconDrawing = {
  box: 16,
  line: "M8 1.25v13.5M1.25 8h13.5M6 3.25l2-2 2 2M6 12.75l2 2 2-2M3.25 6l-2 2 2 2M12.75 6l2 2-2 2",
};
export const pictureInPicture16: IconDrawing = {
  box: 16,
  line: "M2.75 2.75h10.5a1 1 0 0 1 1 1v8.5a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1v-8.5a1 1 0 0 1 1-1Z",
  fill: "M8 8h4.5v3.5H8Z",
};
export const power16: IconDrawing = { box: 16, line: "M8 1.25v6.5M4.45 3.45a6 6 0 1 0 7.1 0" };
// The turn is the family's history arrow without its clock hands.
export const rotateCcw16: IconDrawing = {
  box: 16,
  fill: "m.427 1.927 1.215 1.215a8.002 8.002 0 1 1-1.6 5.685.75.75 0 1 1 1.493-.154 6.5 6.5 0 1 0 1.18-4.458l1.358 1.358A.25.25 0 0 1 3.896 6H.25A.25.25 0 0 1 0 5.75V2.104a.25.25 0 0 1 .427-.177Z",
};
export const rotateCw16: IconDrawing = {
  box: 16,
  fill: "m15.573 1.927l-1.215 1.215a8.002 8.002 0 1 0 1.6 5.685a0.75 0.75 0 1 0 -1.493 -0.154a6.5 6.5 0 1 1 -1.18 -4.458l-1.358 1.358A0.25 0.25 0 0 0 12.104 6H15.75A0.25 0.25 0 0 0 16 5.75V2.104a0.25 0.25 0 0 0 -0.427 -0.177Z",
};
export const save16: IconDrawing = {
  box: 16,
  line: "M2.75 1.75H11l3.25 3.25v8.25a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1V2.75a1 1 0 0 1 1-1ZM4.75 14V9.75h6.5V14M5.25 2v3.25h4.5V2",
};
export const slash16: IconDrawing = { box: 16, line: "M5.5 13.5l5-11" };
// The family's checkbox with no tick; its own square is half this size.
export const frame16: IconDrawing = {
  box: 16,
  line: "M2.75 1.75h10.5a1 1 0 0 1 1 1v10.5a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1V2.75a1 1 0 0 1 1-1Z",
};
export const squareDashed16: IconDrawing = {
  box: 16,
  line: "M1.75 4V2.75a1 1 0 0 1 1-1H4M12 1.75h1.25a1 1 0 0 1 1 1V4M14.25 12v1.25a1 1 0 0 1-1 1H12M4 14.25H2.75a1 1 0 0 1-1-1V12M6.75 1.75h2.5M6.75 14.25h2.5M1.75 6.75v2.5M14.25 6.75v2.5",
};
export const tablet16: IconDrawing = {
  box: 16,
  line: "M3.75 1.25h8.5a1.5 1.5 0 0 1 1.5 1.5v10.5a1.5 1.5 0 0 1-1.5 1.5h-8.5a1.5 1.5 0 0 1-1.5-1.5V2.75a1.5 1.5 0 0 1 1.5-1.5ZM6.75 11.75h2.5",
};
export const truck16: IconDrawing = {
  box: 16,
  line: "M2.25 11.25h-.5a1 1 0 0 1-1-1v-6.5a1 1 0 0 1 1-1h6.5a1 1 0 0 1 1 1v7.5h-3M9.25 6.25h2.9a1 1 0 0 1 .75.34l2.1 2.4a1 1 0 0 1 .25.66v.6a1 1 0 0 1-1 1h-.5M4.25 13.25a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM11.75 13.25a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z",
};
// The family's speaker with its outer wave gone.
export const volumeLow16: IconDrawing = {
  box: 16,
  fill: "M7.563 2.069A.75.75 0 0 1 8 2.75v10.5a.751.751 0 0 1-1.238.57L3.472 11H1.75A1.75 1.75 0 0 1 0 9.25v-2.5C0 5.784.784 5 1.75 5h1.723l3.289-2.82a.75.75 0 0 1 .801-.111ZM6.5 4.38 4.238 6.319a.748.748 0 0 1-.488.181h-2a.25.25 0 0 0-.25.25v2.5c0 .138.112.25.25.25h2c.179 0 .352.064.488.18L6.5 11.62ZM11.536 4.463l-.001.001a5 5 0 0 1 0 7.07.749.749 0 0 1-1.275-.326.749.749 0 0 1 .215-.734 3.5 3.5 0 0 0 0-4.95.75.75 0 1 1 1.061-1.061Z",
};
// The state work is in: eight dots round one, Octant's own mark. What is lit
// says the state, so it reads without its colour.
export const stateWorking16: IconDrawing = { box: 16, dots: "123104115" };
export const stateNeedsYou16: IconDrawing = { box: 16, dots: "333353333" };
export const stateFinished16: IconDrawing = { box: 16, dots: "555505555" };
export const stateFailed16: IconDrawing = { box: 16, dots: "505050505" };
export const stateLimited16: IconDrawing = { box: 16, dots: "555050555" };
export const stateWaiting16: IconDrawing = { box: 16, dots: "111555111" };
export const stateLater16: IconDrawing = { box: 16, dots: "252255222" };
export const statePaused16: IconDrawing = { box: 16, dots: "505505505" };
export const stateIdle16: IconDrawing = { box: 16, dots: "222202222" };
