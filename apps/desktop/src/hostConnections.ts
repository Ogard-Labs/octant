import type { CommandLinePort } from "./canvasFrameGuard";

/**
 * Chromium opens at most six connections to one address over plain HTTP. A
 * window keeps one open for each thing it follows live (every thread it shows,
 * the turn that runs, the files), so with a few threads side by side nothing was
 * left, and a press on another thread waited until one of them ended. The host
 * the window talks to is on this computer, where the limit protects nothing.
 */
export function liftHostConnectionLimit(commandLine: CommandLinePort): void {
  commandLine.appendSwitch("ignore-connections-limit", "127.0.0.1,localhost");
}
