import { CANVAS_DESIGN_BRIDGE_CHANNEL } from "@octant/contracts/canvas";
import {
  CONNECTOR_APP_BRIDGE_CHANNEL,
  type ConnectorAppToolCallOutcome,
} from "@octant/contracts/connector-apps";
import { describe, expect, it } from "vitest";
import { CanvasClientFailure } from "./canvasClient";
import { RemoteConnectionError } from "./remoteConnection";
import {
  connectorAppLoadFailure,
  connectorAppResultPayload,
  connectorAppPairedShell,
  readConnectorAppCall,
  relayConnectorAppCalls,
} from "./connectorAppCalls";

const call = (id: number, payload = '{"name":"save-note","arguments":{"text":"hi"}}') => ({
  channel: CONNECTOR_APP_BRIDGE_CHANNEL,
  type: "app-call",
  id,
  payload,
});

describe("opening a saved connector app", () => {
  it("distinguishes a refused session renewal from a temporary network interruption", () => {
    for (const category of ["unauthorized", "incompatible", "host-changed", "invalid"] as const) {
      const failure = connectorAppLoadFailure(
        new RemoteConnectionError(category, "private detail"),
      );
      expect(failure.kind).toBe("unavailable");
      expect(failure.reason).not.toContain("private detail");
    }
    const paused = new RemoteConnectionError("unavailable", "paused", "remote-access-paused");
    expect(connectorAppLoadFailure(paused)).toMatchObject({
      kind: "unavailable",
      reason: expect.stringContaining("Remote access is paused"),
    });
    expect(connectorAppLoadFailure(new RemoteConnectionError("unavailable", "timeout")).kind).toBe(
      "disconnected",
    );
  });

  it("distinguishes interrupted reads from denied or malformed replies on both transports", () => {
    expect(connectorAppLoadFailure(new TypeError("offline")).kind).toBe("disconnected");
    for (const status of [200, 400, 401, 403, 404, 408, 429, 502, 503]) {
      const expected = [408, 429, 502, 503].includes(status) ? "disconnected" : "unavailable";
      expect(connectorAppLoadFailure(new CanvasClientFailure("failed", status)).kind).toBe(
        expected,
      );
      expect(connectorAppLoadFailure(new Response(null, { status })).kind).toBe(expected);
    }
  });
});

describe("a connector app page's tool calls", () => {
  it("repeats the Canvas bridge channel", () => {
    expect(CONNECTOR_APP_BRIDGE_CHANNEL).toBe(CANVAS_DESIGN_BRIDGE_CHANNEL);
  });

  it("keeps the paired app inside its own frame and delegates only requested features", () => {
    const page = connectorAppPairedShell(
      "</SCRIPT><script>window.app = true</script>",
      ["camera"],
      "test-mount",
    );
    expect(page).toContain('frame.setAttribute("sandbox", "allow-scripts allow-forms")');
    expect(page).not.toContain("allow-same-origin");
    expect(page).toContain(
      "camera 'src'; microphone 'none'; geolocation 'none'; clipboard-write 'none'",
    );
    expect(page.match(/<script\b/gi)).toHaveLength(1);
    expect(page.match(/<\/script\b/gi)).toHaveLength(1);
  });

  it("a forged, oversized or non-app page's call message is ignored", () => {
    expect(readConnectorAppCall(call(1))).toEqual({
      id: 1,
      name: "save-note",
      inputJson: '{"text":"hi"}',
    });
    expect(readConnectorAppCall({ ...call(1), channel: "other" })).toBeUndefined();
    expect(readConnectorAppCall({ ...call(1), type: "app-result" })).toBeUndefined();
    expect(readConnectorAppCall(call(0))).toBeUndefined();
    expect(readConnectorAppCall(call(-1))).toBeUndefined();
    expect(readConnectorAppCall(call(1, "not json"))).toBeUndefined();
    expect(readConnectorAppCall(call(1, '{"arguments":{}}'))).toBeUndefined();
    expect(readConnectorAppCall(call(1, '{"name":"x","arguments":[1]}'))).toBeUndefined();
    const oversized = JSON.stringify({ name: "x", arguments: { text: "a".repeat(512 * 1024) } });
    expect(readConnectorAppCall(call(1, oversized))).toBeUndefined();
  });

  it("an app may have 16 requests waiting and the 17th is refused", async () => {
    const posted: Array<readonly [number, string]> = [];
    const answers: Array<(outcome: ConnectorAppToolCallOutcome) => void> = [];
    const signals: Array<AbortSignal> = [];
    const relay = relayConnectorAppCalls({
      ask: (_call, signal) => {
        signals.push(signal);
        return new Promise((resolve) => answers.push(resolve));
      },
      post: (id, payload) => posted.push([id, payload]),
    });
    for (let id = 1; id <= 17; id += 1) expect(relay.take(call(id))).toBe(true);
    expect(answers).toHaveLength(16);
    expect(posted).toEqual([[17, '{"refused":"too-many-at-once"}']]);
    // An answer frees a place, and its result goes back raw.
    answers[0]?.({ kind: "result", resultJson: '{"content":[]}', isError: false });
    await Promise.resolve();
    await Promise.resolve();
    expect(posted.at(-1)).toEqual([1, '{"result":{"content":[]},"isError":false}']);
    relay.take(call(18));
    expect(answers).toHaveLength(17);
    // Stop withdraws every call still waiting, and nothing is answered after it.
    relay.close();
    expect(signals.slice(1).every((signal) => signal.aborted)).toBe(true);
    answers[1]?.({ kind: "refused", reason: "declined" });
    await Promise.resolve();
    expect(posted).toHaveLength(2);
  });

  it("refuses a result the page could not be sent", () => {
    expect(
      connectorAppResultPayload({
        kind: "result",
        resultJson: `"${"a".repeat(2 * 1024 * 1024)}"`,
        isError: false,
      }),
    ).toBe('{"refused":"result-too-large"}');
  });
});
