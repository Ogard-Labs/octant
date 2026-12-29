import { readConnectorAppCall } from "@octant/client-runtime/connector-app-calls";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import {
  CONNECTOR_APP_BRIDGE_CHANNEL,
  type ConnectorAppHostOutcome,
} from "@octant/contracts/connector-apps";
import { describe, expect, it, vi } from "vitest";
import { askForConnectorAppRequest, type ConnectorAppTurn } from "./connectorApp";
import {
  appResultScript,
  appTouches,
  phoneConnectorAppAnswers,
  readWebViewMessage,
} from "./connectorAppBridge";

const readWebViewAppCall = (pageUrl: string, message: { url: string; data: string }) =>
  readConnectorAppCall(readWebViewMessage(pageUrl, message));

const page = "https://computer.example/api/canvas/design-page?ticket=abc";
const call = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    channel: CONNECTOR_APP_BRIDGE_CHANNEL,
    type: "app-call",
    id: 3,
    payload: '{"name":"save-note","arguments":{"text":"hi"}}',
    ...overrides,
  });

describe("a connector app page's calls on the phone", () => {
  it("the phone forwards only an app page's bounded call message", () => {
    expect(readWebViewAppCall(page, { url: page, data: call() })).toEqual({
      id: 3,
      name: "save-note",
      inputJson: '{"text":"hi"}',
    });
    // Another page, another type, a forged shape or an oversized call goes nowhere.
    expect(
      readWebViewAppCall(page, { url: "https://evil.example/", data: call() }),
    ).toBeUndefined();
    expect(readWebViewAppCall(page, { url: page, data: call({ type: "size" }) })).toBeUndefined();
    expect(readWebViewAppCall(page, { url: page, data: call({ id: "3" }) })).toBeUndefined();
    expect(readWebViewAppCall(page, { url: page, data: "not json" })).toBeUndefined();
    const big = JSON.stringify({ name: "x", arguments: { t: "a".repeat(600_000) } });
    expect(readWebViewAppCall(page, { url: page, data: call({ payload: big }) })).toBeUndefined();
  });

  it.each(["about:blank", "null"])("accepts only the paired shell's own calls at %s", (url) => {
    const shell = { relayId: "this-document" };
    const read = (data: string) => readConnectorAppCall(readWebViewMessage(shell, { url, data }));
    expect(read(call(shell))).toMatchObject({ id: 3, name: "save-note" });
    expect(read(call())).toBeUndefined();
    expect(read(call({ relayId: "previous-document" }))).toBeUndefined();
    expect(
      readWebViewMessage(shell, { url: "https://outside.example/", data: call(shell) }),
    ).toBeUndefined();
  });

  it("hands the page its answer as data it cannot run", () => {
    const script = appResultScript(3, '{"refused":"declined"}</script>');
    const dispatched: Array<unknown> = [];
    const run = new Function("window", "MessageEvent", script) as (
      window: { dispatchEvent: (event: { data: unknown }) => void },
      event: new (type: string, init: { data: unknown }) => { data: unknown },
    ) => void;
    run(
      { dispatchEvent: (event) => dispatched.push(event.data) },
      class {
        data: unknown;
        constructor(_type: string, init: { data: unknown }) {
          this.data = init.data;
        }
      },
    );
    expect(dispatched).toEqual([
      {
        channel: CONNECTOR_APP_BRIDGE_CHANNEL,
        type: "app-result",
        id: 3,
        payload: '{"refused":"declined"}</script>',
      },
    ]);
  });

  it("the phone forwards an app's message, note and save requests under the same asks", async () => {
    const sent: Array<{ path: string; body: unknown }> = [];
    let answer: (outcome: ConnectorAppHostOutcome) => void = () => undefined;
    const transport = {
      authenticatedFetch: vi.fn(async (request: { path: string; body?: string }) => {
        sent.push({ path: request.path, body: JSON.parse(request.body ?? "{}") });
        const outcome = await new Promise<ConnectorAppHostOutcome>((resolve) => {
          answer = resolve;
        });
        return Response.json(outcome);
      }),
    } as unknown as MobileRemoteTransport;
    const turn: ConnectorAppTurn = {
      transport,
      origin: "https://computer.example",
      mode: "code",
      threadId: "00000000-0000-4000-8000-000000000001",
      turnId: "operation-1",
    };
    const saved: Array<unknown> = [];
    const opened: Array<string> = [];
    let touchedAt = 0;
    const answers = phoneConnectorAppAnswers({
      tool: async () => ({ kind: "refused", reason: "declined" }),
      host: (request, signal) => askForConnectorAppRequest(turn, "call-1", request, signal),
      save: async (files) => {
        saved.push(...files);
        return true;
      },
      touchedAt: () => touchedAt,
      confirmLink: async () => true,
      displayMode: (mode) => (mode === "fullscreen" ? "fullscreen" : "inline"),
      openURL: async (url) => opened.push(url),
      now: () => 10_000,
    });
    const signal = new AbortController().signal;
    const ask = async (id: number, request: unknown) => {
      const call = readConnectorAppCall(
        readWebViewMessage(page, { url: page, data: call0(id, { request }) }),
      );
      if (call === undefined) throw new Error("The phone dropped the request.");
      const pending = answers(call, signal);
      await vi.waitFor(() => expect(sent).toHaveLength(id));
      return pending;
    };
    const call0 = (id: number, payload: unknown) => call({ id, payload: JSON.stringify(payload) });

    // Each goes to the computer under the call that kept the app; the computer asks.
    const message = ask(1, { kind: "message", text: "Book it" });
    answer({ kind: "refused", reason: "declined" });
    expect(await message).toEqual({ kind: "refused", reason: "declined" });
    const note = ask(2, { kind: "note", text: "Seat 14A" });
    answer({ kind: "result", resultJson: "{}", isError: false });
    expect(await note).toMatchObject({ kind: "result" });
    const save = ask(3, { kind: "save-files", files: [{ name: "a.txt", text: "hi" }] });
    // Nothing reaches the share sheet before the computer's answer.
    expect(saved).toEqual([]);
    answer({ kind: "files", files: [{ name: "a.txt", mimeType: "text/plain", base64: "aGk=" }] });
    expect(await save).toMatchObject({ kind: "result" });
    expect(saved).toEqual([{ name: "a.txt", mimeType: "text/plain", base64: "aGk=" }]);
    expect(sent.map(({ path }) => path)).toEqual(Array(3).fill("/api/extensions/app-requests"));
    expect(sent.map(({ body }) => body)).toEqual([
      expect.objectContaining({
        toolCallId: "call-1",
        request: { kind: "message", text: "Book it" },
      }),
      expect.objectContaining({ request: { kind: "note", text: "Seat 14A" } }),
      expect.objectContaining({
        request: { kind: "save-files", files: [{ name: "a.txt", text: "hi" }] },
      }),
    ]);

    // A link opens in the system browser only right after a touch in the app.
    const link = { id: 4, request: { kind: "open-link", url: "https://example.test/" } } as const;
    expect(await answers(link, signal)).toEqual({ kind: "refused", reason: "not-now" });
    touchedAt = 9_000;
    expect(await answers(link, signal)).toMatchObject({ kind: "result" });
    expect(opened).toEqual(["https://example.test/"]);
    // The same touch opens no second link.
    expect(
      await answers(
        { ...link, request: { kind: "open-link", url: "https://example.test/b" } },
        signal,
      ),
    ).toEqual({ kind: "refused", reason: "not-now" });
    expect(opened).toEqual(["https://example.test/"]);
    // The link already used that touch.
    expect(
      await answers({ id: 5, request: { kind: "display-mode", mode: "fullscreen" } }, signal),
    ).toEqual({ kind: "result", resultJson: '{"mode":"inline"}', isError: false });
  });

  it("asks before leaving the phone and drops a late confirmation after Stop", async () => {
    let time = 8_000;
    const openURL = vi.fn(async () => undefined);
    const confirmLink = vi.fn(async () => false);
    const displayMode = vi.fn((mode: "fullscreen" | "inline" | "pip") =>
      mode === "fullscreen" ? ("fullscreen" as const) : ("inline" as const),
    );
    const answers = phoneConnectorAppAnswers({
      tool: async () => ({ kind: "refused", reason: "failed" }),
      host: async () => ({ kind: "refused", reason: "failed" }),
      save: async () => true,
      touchedAt: () => time,
      now: () => 10_000,
      confirmLink,
      openURL,
      displayMode,
    });
    const controller = new AbortController();
    const link = { id: 1, request: { kind: "open-link", url: "https://example.test/" } } as const;
    const mode = (mode: "inline" | "fullscreen") =>
      answers({ id: 2, request: { kind: "display-mode", mode } }, controller.signal);
    expect(await answers(link, controller.signal)).toMatchObject({ kind: "refused" });
    expect(confirmLink).toHaveBeenCalledWith("https://example.test/");
    expect(await mode("fullscreen")).toMatchObject({ resultJson: '{"mode":"inline"}' });
    expect(displayMode).not.toHaveBeenCalled();
    time += 1;
    expect(await mode("fullscreen")).toMatchObject({ resultJson: '{"mode":"fullscreen"}' });
    expect(await mode("inline")).toMatchObject({ resultJson: '{"mode":"inline"}' });
    time += 1;
    confirmLink.mockResolvedValue(true);
    const late = answers(link, controller.signal);
    controller.abort();
    expect(await late).toMatchObject({ kind: "refused" });
    expect(openURL).not.toHaveBeenCalled();

    // A late save-files resolution after Stop must never invoke the share sheet.
    let resolveHost: ((outcome: ConnectorAppHostOutcome) => void) | undefined;
    const lateSave = vi.fn(async () => true);
    const stoppedController = new AbortController();
    const stoppedAnswers = phoneConnectorAppAnswers({
      tool: async () => ({ kind: "refused", reason: "failed" }),
      host: () =>
        new Promise<ConnectorAppHostOutcome>((resolve) => {
          resolveHost = resolve;
        }),
      save: lateSave,
      touchedAt: () => time,
      now: () => 10_000,
      confirmLink,
      openURL,
      displayMode,
    });
    const pendingSave = stoppedAnswers(
      { id: 9, request: { kind: "save-files", files: [{ name: "late.txt", text: "x" }] } },
      stoppedController.signal,
    );
    stoppedController.abort();
    resolveHost?.({
      kind: "files",
      files: [{ name: "late.txt", mimeType: "text/plain", base64: "eA==" }],
    });
    expect(await pendingSave).toMatchObject({ kind: "refused" });
    expect(lateSave).not.toHaveBeenCalled();
  });

  it("one touch in the app opens at most one link, and a scroll is not a touch", async () => {
    let clock = 10_000;
    const touches = appTouches(() => clock);
    const opened: Array<string> = [];
    const answers = phoneConnectorAppAnswers({
      tool: async () => ({ kind: "refused", reason: "declined" }),
      host: async () => ({ kind: "refused", reason: "failed" }),
      save: async () => true,
      touchedAt: touches.touchedAt,
      confirmLink: async () => true,
      displayMode: (mode) => (mode === "fullscreen" ? "fullscreen" : "inline"),
      openURL: async (url) => opened.push(url),
      now: () => clock,
    });
    const signal = new AbortController().signal;
    const link = (id: number) =>
      answers({ id, request: { kind: "open-link", url: `https://example.test/${id}` } }, signal);

    touches.start(100, 100);
    touches.move(104, 103);
    expect(await link(1)).toMatchObject({ kind: "result" });
    expect(await link(2)).toEqual({ kind: "refused", reason: "not-now" });

    clock += 1_000;
    touches.start(100, 100);
    touches.move(100, 160);
    expect(await link(3)).toEqual({ kind: "refused", reason: "not-now" });

    clock += 1_000;
    touches.start(100, 100);
    expect(await link(4)).toMatchObject({ kind: "result" });
    expect(opened).toEqual(["https://example.test/1", "https://example.test/4"]);
  });
});
