import { readConnectorAppCall } from "@octant/client-runtime/connector-app-calls";
import { CONNECTOR_APP_BRIDGE_CHANNEL } from "@octant/contracts/connector-apps";
import { describe, expect, it } from "vitest";
import { appResultScript, readWebViewMessage } from "./connectorAppBridge";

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
});
