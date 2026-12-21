import { CANVAS_DESIGN_BRIDGE_CHANNEL } from "@octant/contracts/canvas";

/** A value written into script text, with nothing in it that could end the script or a line. */
export function scriptLiteral(value: unknown): string {
  return JSON.stringify(value).replace(
    /[<>&/\u2028\u2029]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/** What a scene's stand-in page says every second, as a running design's page must. */
export const RUNNING_PAGE_HEARTBEAT = `const beat = () => parent.postMessage(${scriptLiteral({
  channel: CANVAS_DESIGN_BRIDGE_CHANNEL,
  type: "heartbeat",
})}, "*"); beat(); setInterval(beat, 1000);`;
