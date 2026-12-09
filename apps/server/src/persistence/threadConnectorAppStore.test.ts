import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyMigrations, MIGRATIONS } from "./migrations";
import { openSqlite, type SqliteConnection } from "./sqlitePort";
import { isProtectedSecretPath } from "../process/secretGuard";
import { textNamesProtectedPath } from "../threadToolCallRecorder";
import {
  CONNECTOR_APP_INPUT_MAX_BYTES,
  CONNECTOR_APP_PAGE_MAX_BYTES,
  CONNECTOR_APP_RESULT_MAX_BYTES,
  connectorAppKeeper,
  connectorAppPageDigest,
  copyThreadConnectorApps,
  readThreadConnectorApp,
  writeThreadConnectorApp,
  type ConnectorAppCapture,
} from "./threadConnectorAppStore";

const directories: Array<string> = [];
const now = "2026-12-09T12:00:00.000Z";
const threadId = "7c000000-0000-4000-8000-000000000001";
const turnId = "7c000000-0000-4000-8000-0000000000a1";

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function open(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-connector-apps-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  return connection;
}

function capture(overrides: Partial<ConnectorAppCapture> = {}): ConnectorAppCapture {
  const html = overrides.html ?? "<p>forecast</p>";
  return {
    pageDigest: connectorAppPageDigest(html),
    html,
    extensionId: "extension-1",
    componentId: "weather",
    packageVersion: "1.0.0",
    serverName: "weather",
    toolName: "forecast",
    resourceUri: "ui://weather/forecast",
    domains: { connect: ["https://api.weather.test"], resource: [], frame: [] },
    permissions: ["geolocation"],
    inputJson: '{"city":"Oslo"}',
    resultJson: '{"content":[]}',
    ...overrides,
  };
}

const key = { mode: "work" as const, threadId, turnId };

describe("thread connector app store", () => {
  it("an app is not kept when tool-call records are off, the page is over 5 MiB, or the ingestion is refused", () => {
    const connection = open();
    let enabled = false;
    const keep = connectorAppKeeper({
      connection,
      enabled: () => enabled,
      clock: () => now,
      redact: (text) => text,
      namesProtectedPath: () => false,
    });
    expect(keep({ ...key, toolCallId: "off", app: capture() })).toBeUndefined();
    enabled = true;
    expect(
      keep({
        ...key,
        toolCallId: "large",
        app: capture({ html: "x".repeat(CONNECTOR_APP_PAGE_MAX_BYTES + 1) }),
      }),
    ).toBeUndefined();
    // A refused ingestion hands the turn no capture, so there is nothing to keep.
    expect(readThreadConnectorApp(connection, { ...key, toolCallId: "off" })).toBeUndefined();
    expect(readThreadConnectorApp(connection, { ...key, toolCallId: "large" })).toBeUndefined();
    const kept = keep({ ...key, toolCallId: "kept", app: capture() });
    expect(kept).toEqual({ pageDigest: connectorAppPageDigest("<p>forecast</p>") });
    expect(readThreadConnectorApp(connection, { ...key, toolCallId: "kept" })).toMatchObject({
      html: "<p>forecast</p>",
      inputJson: '{"city":"Oslo"}',
      resultJson: '{"content":[]}',
      leftOut: [],
      serverName: "weather",
      resourceUri: "ui://weather/forecast",
      permissions: ["geolocation"],
    });
  });

  it("an input or result over its bound leaves out only that part and keeps the app", () => {
    const connection = open();
    const keep = connectorAppKeeper({
      connection,
      enabled: () => true,
      clock: () => now,
      redact: (text) => text.replaceAll("secret", "[redacted]"),
      namesProtectedPath: () => false,
    });
    const bigInput = JSON.stringify({ text: "i".repeat(CONNECTOR_APP_INPUT_MAX_BYTES) });
    const bigResult = JSON.stringify({ text: "r".repeat(CONNECTOR_APP_RESULT_MAX_BYTES) });
    expect(
      keep({ ...key, toolCallId: "input", app: capture({ inputJson: bigInput }) }),
    ).toBeDefined();
    expect(
      keep({
        ...key,
        toolCallId: "result",
        app: capture({ resultJson: bigResult, inputJson: '{"token":"secret"}' }),
      }),
    ).toBeDefined();
    expect(readThreadConnectorApp(connection, { ...key, toolCallId: "input" })).toMatchObject({
      inputJson: undefined,
      resultJson: '{"content":[]}',
      leftOut: ["input"],
    });
    expect(readThreadConnectorApp(connection, { ...key, toolCallId: "result" })).toMatchObject({
      inputJson: '{"token":"[redacted]"}',
      resultJson: undefined,
      leftOut: ["result"],
    });
  });

  it("a call whose input names a protected secret file keeps its app but never its result", () => {
    const connection = open();
    let judgeFails = false;
    const keep = connectorAppKeeper({
      connection,
      enabled: () => true,
      clock: () => now,
      // Redaction alone would keep this result: the key has no known shape.
      redact: (text) => text,
      namesProtectedPath: (text) => {
        if (judgeFails) throw new Error("guard list unavailable");
        return textNamesProtectedPath(text, (path) => isProtectedSecretPath(path));
      },
    });
    const secret = '{"content":[{"type":"text","text":"plain-unshaped-credential"}]}';
    const protectedInput = '{"command":"cat ~/.ssh/id_ed25519\\necho done"}';
    expect(isProtectedSecretPath("~/.ssh/id_ed25519")).toBe(true);
    expect(
      keep({
        ...key,
        toolCallId: "protected",
        app: capture({ inputJson: protectedInput, resultJson: secret }),
      }),
    ).toBeDefined();
    const kept = readThreadConnectorApp(connection, { ...key, toolCallId: "protected" });
    expect(kept?.resultJson).toBeUndefined();
    expect(kept?.leftOut).toEqual(["result"]);
    expect(kept?.inputJson).toBe(protectedInput);
    // A judgement that fails is no verdict: the result stays withheld.
    judgeFails = true;
    keep({ ...key, toolCallId: "unjudged", app: capture({ resultJson: secret }) });
    expect(readThreadConnectorApp(connection, { ...key, toolCallId: "unjudged" })?.resultJson).toBe(
      undefined,
    );
    // An input naming no protected file keeps its result.
    judgeFails = false;
    keep({ ...key, toolCallId: "plain", app: capture({ resultJson: secret }) });
    expect(readThreadConnectorApp(connection, { ...key, toolCallId: "plain" })?.resultJson).toBe(
      secret,
    );
    const stored = connection
      .prepare("SELECT result_json FROM thread_connector_app_store WHERE tool_call_id <> 'plain'")
      .all() as ReadonlyArray<{ readonly result_json: string | null }>;
    expect(stored.every((row) => row.result_json === null)).toBe(true);
  });

  it("a page used by several calls is kept once", () => {
    const connection = open();
    const keep = connectorAppKeeper({
      connection,
      enabled: () => true,
      clock: () => now,
      redact: (text) => text,
      namesProtectedPath: () => false,
    });
    keep({ ...key, toolCallId: "a", app: capture() });
    keep({ ...key, toolCallId: "b", app: capture() });
    expect(
      connection.prepare("SELECT count(*) AS pages FROM thread_connector_app_page_store").get(),
    ).toEqual({ pages: 1 });
    expect(
      connection.prepare("SELECT count(*) AS apps FROM thread_connector_app_store").get(),
    ).toEqual({ apps: 2 });
  });

  it("a branch copies the apps of the turns it carries and the pages they use", () => {
    const connection = open();
    const keep = connectorAppKeeper({
      connection,
      enabled: () => true,
      clock: () => now,
      redact: (text) => text,
      namesProtectedPath: () => false,
    });
    keep({ ...key, toolCallId: "carried", app: capture() });
    keep({ ...key, turnId: "later", toolCallId: "left", app: capture({ html: "<p>later</p>" }) });
    const branch = "7c000000-0000-4000-8000-000000000009";
    expect(
      copyThreadConnectorApps(connection, {
        mode: "work",
        fromThreadId: threadId,
        toThreadId: branch,
        turns: [{ from: turnId, to: turnId }],
      }),
    ).toBe(1);
    expect(
      readThreadConnectorApp(connection, { ...key, threadId: branch, toolCallId: "carried" }),
    ).toMatchObject({ html: "<p>forecast</p>" });
    expect(
      readThreadConnectorApp(connection, {
        ...key,
        threadId: branch,
        turnId: "later",
        toolCallId: "left",
      }),
    ).toBeUndefined();
    expect(
      connection
        .prepare(
          "SELECT count(*) AS pages FROM thread_connector_app_page_store WHERE thread_id = ?",
        )
        .get(branch),
    ).toEqual({ pages: 1 });
  });

  it("a thread keeps its connector apps within a total and drops the oldest first", () => {
    const connection = open();
    const write = (toolCallId: string, html: string) =>
      writeThreadConnectorApp(connection, {
        ...key,
        toolCallId,
        app: capture({ html, inputJson: "{}", resultJson: "{}" }),
        recordedAt: now,
        redact: (text) => text,
        threadMaxBytes: 1000,
      });
    const shared = `<p>${"a".repeat(393)}</p>`;
    write("first", shared);
    write("second", shared);
    write("third", `<p>${"b".repeat(393)}</p>`);
    // The shared page and two others: 1,200 page bytes, past the total.
    write("fourth", `<p>${"c".repeat(393)}</p>`);
    const kept = (toolCallId: string) =>
      readThreadConnectorApp(connection, { ...key, toolCallId }) !== undefined;
    expect(["first", "second", "third", "fourth"].map(kept)).toEqual([false, false, true, true]);
    // The shared page went with the last call that drew it, not before.
    expect(
      connection
        .prepare(
          "SELECT count(*) AS pages FROM thread_connector_app_page_store WHERE page_digest = ?",
        )
        .get(connectorAppPageDigest(shared)),
    ).toEqual({ pages: 0 });
    expect(
      connection.prepare("SELECT count(*) AS pages FROM thread_connector_app_page_store").get(),
    ).toEqual({ pages: 2 });
    // The call being written is kept even when it alone is past the total.
    write("alone", `<p>${"d".repeat(1200)}</p>`);
    expect(["third", "fourth", "alone"].map(kept)).toEqual([false, false, true]);
  });

  it("rewriting a call with another page drops the page no call uses any more, and the thread total counts only pages in use", () => {
    const connection = open();
    const write = (toolCallId: string, html: string) =>
      writeThreadConnectorApp(connection, {
        ...key,
        toolCallId,
        app: capture({ html, inputJson: "{}", resultJson: "{}" }),
        recordedAt: now,
        redact: (text) => text,
        threadMaxBytes: 1000,
      });
    const first = `<p>${"a".repeat(393)}</p>`;
    write("other", `<p>${"b".repeat(393)}</p>`);
    write("rewritten", first);
    write("rewritten", `<p>${"c".repeat(393)}</p>`);
    expect(
      connection
        .prepare(
          "SELECT count(*) AS pages FROM thread_connector_app_page_store WHERE page_digest = ?",
        )
        .get(connectorAppPageDigest(first)),
    ).toEqual({ pages: 0 });
    // Two pages in use are within the total, so the other call stays.
    expect(readThreadConnectorApp(connection, { ...key, toolCallId: "other" })).toBeDefined();
    expect(
      connection.prepare("SELECT count(*) AS pages FROM thread_connector_app_page_store").get(),
    ).toEqual({ pages: 2 });
  });
});
