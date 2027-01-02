/**
 * The engine blends a letter's edge into its picture by the edge's own alpha,
 * and does the same to the alpha itself. On an opaque ground that shows
 * nowhere. On a clear one the edge ends up half as strong as it is, so dark
 * letters on a light pane came out thin and broken. Its colours blend as they
 * do; the alpha adds up instead. The engine has no option for it, and asks for
 * its blend again whenever it starts over, so the answer stays on its context.
 */
export function keepLetterWeight(terminal: HTMLElement | undefined): void {
  for (const canvas of terminal?.querySelectorAll("canvas") ?? []) {
    // Only the engine's GPU canvas answers: the others hold a flat context.
    const gl = canvas.getContext("webgl2");
    if (gl === null) continue;
    gl.blendFunc = (source, destination) =>
      gl.blendFuncSeparate(source, destination, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }
}
