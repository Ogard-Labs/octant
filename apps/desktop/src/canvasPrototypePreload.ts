import { ipcRenderer } from "electron";

/**
 * The preload of a running Canvas prototype's page in the prototype host. The
 * page's bridge script posts to `parent`, which for a page of its own is the
 * page's window; this forwards those messages to the host process. It is the
 * only thing that runs here: no API is exposed to the page, and what it
 * forwards is cut down to the fields a bridge message has, because the page
 * can post anything and the app bounds and checks each claim again. A
 * connector app's tool call carries its `id` and bounded `payload`, and the
 * host's answer comes back here and is posted into the page as the page
 * itself; the host sends an answer only to a page run from an app's ticket.
 * Present's next or previous step comes the same way, under an id: it is
 * posted into the page for its bridge to offer the page, and the bridge's
 * answer is cut down to that id and whether the page used the step.
 *
 * The strings repeat `CANVAS_DESIGN_BRIDGE_CHANNEL`,
 * `CANVAS_PROTOTYPE_PAGE_BRIDGE_CHANNEL`, `CANVAS_PROTOTYPE_APP_RESULT_CHANNEL`,
 * `CANVAS_PROTOTYPE_STEP_CHANNEL`, `CANVAS_PROTOTYPE_THEME_CHANNEL` and the app
 * call bounds. A sandboxed preload
 * cannot afford to load the contracts package for a few constants, and a test
 * holds them equal.
 */
const PAGE_CHANNEL = "octant-design-frame@1";
const HOST_CHANNEL = "octant-canvas-prototype-bridge";
const APP_RESULT_CHANNEL = "octant-canvas-prototype-app-result";
const STEP_CHANNEL = "octant-canvas-prototype-step";
const THEME_CHANNEL = "octant-canvas-prototype-theme";
const MAX_TEXT = 1_000;
const MAX_CALL_BYTES = 512 * 1024;
const encoder = new TextEncoder();

const callId = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

window.addEventListener("message", (event: MessageEvent) => {
  if (event.source !== window) return;
  const data: unknown = event.data;
  if (typeof data !== "object" || data === null || Array.isArray(data)) return;
  const record = data as Record<string, unknown>;
  if (record.channel !== PAGE_CHANNEL || typeof record.type !== "string") return;
  // Its own answers and questions are posted here too; they are not the
  // page's to send.
  if (record.type === "app-result" || record.type === "step" || record.type === "theme") return;
  if (record.type === "step-result") {
    const { id, used } = record;
    if (!callId(id) || typeof used !== "boolean") return;
    ipcRenderer.send(HOST_CHANNEL, { channel: PAGE_CHANNEL, type: "step-result", id, used });
    return;
  }
  if (record.type === "app-call") {
    const { id, payload } = record;
    if (!callId(id) || typeof payload !== "string") return;
    if (encoder.encode(payload).byteLength > MAX_CALL_BYTES) return;
    ipcRenderer.send(HOST_CHANNEL, { channel: PAGE_CHANNEL, type: "app-call", id, payload });
    return;
  }
  ipcRenderer.send(HOST_CHANNEL, {
    channel: PAGE_CHANNEL,
    type: record.type.slice(0, 32),
    ...(typeof record.height === "number" ? { height: record.height } : {}),
    ...(typeof record.message === "string" ? { message: record.message.slice(0, MAX_TEXT) } : {}),
  });
});

ipcRenderer.on(APP_RESULT_CHANNEL, (_event, answer: unknown) => {
  if (typeof answer !== "object" || answer === null) return;
  const { id, payload } = answer as Record<string, unknown>;
  if (!callId(id) || typeof payload !== "string") return;
  window.postMessage({ channel: PAGE_CHANNEL, type: "app-result", id, payload }, "*");
});

ipcRenderer.on(THEME_CHANNEL, (_event, theme: unknown) => {
  if (typeof theme !== "object" || theme === null) return;
  const { scheme, tokens } = theme as Record<string, unknown>;
  if ((scheme !== "light" && scheme !== "dark") || !Array.isArray(tokens)) return;
  window.postMessage({ channel: PAGE_CHANNEL, type: "theme", scheme, tokens }, "*");
});

ipcRenderer.on(STEP_CHANNEL, (_event, question: unknown) => {
  if (typeof question !== "object" || question === null) return;
  const { id, step } = question as Record<string, unknown>;
  if (!callId(id) || (step !== "next" && step !== "previous")) return;
  window.postMessage({ channel: PAGE_CHANNEL, type: "step", id, step }, "*");
});
