import { once } from "node:events";
import { createServer } from "node:http";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Effect, Stream } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeCodeCheckoutId,
  decodeCodeRepositoryId,
  decodeThreadId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeProviderSessionId,
  type ThreadWithCheckout,
  type ExtensionEffectiveSnapshot,
  type ProviderRuntimeEvent,
} from "@octant/contracts";
import type { ConnectorAppHostRequest } from "@octant/contracts/connector-apps";
import type { ProviderConnection } from "@octant/provider-sdk/driver";
import { AGENT_PLUGINS_MCP_SCHEMA } from "@octant/plugin-host/agent-plugins";
import { CheckoutTurnRunner } from "../checkout/checkoutTurnRunner";
import { EXTERNAL_CONTENT_FRAME_CLOSE } from "../context/externalContentFraming";
import type { ExternalContentIngestionResult } from "../context/externalContentIngestionStore";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import {
  connectorAppNoteConnectionOn,
  connectorAppNotesContext,
  readThreadConnectorAppNotes,
  writeThreadConnectorAppNote,
} from "../persistence/threadConnectorAppNoteStore";
import {
  connectorAppKeeper,
  connectorAppPageDigest,
  copyThreadConnectorApps,
  readThreadConnectorApp,
  writeThreadConnectorApp,
} from "../persistence/threadConnectorAppStore";
import { AgentPluginMcpSessionManager } from "./agentPluginMcpSessionManager";
import { createConnectorAppRequests } from "./connectorAppRequests";
import { connectorAppCallThread, createConnectorAppToolCalls } from "./connectorAppToolCalls";
import { createConnectorAppToolCallAuthorizer } from "./extensionToolCallAuthorizer";

const now = "2026-12-09T12:00:00.000Z";
const threadId = "17000000-0000-4000-8000-000000000199";
const windowId = "17000000-0000-4000-8000-000000000197" as never;
const host = { scopeId: windowId, actsAsHostPerson: true };
const directories: Array<string> = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function open(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-connector-app-requests-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  return connection;
}

const app = {
  extensionId: "15000000-0000-4000-8000-000000000001",
  componentId: "mcp-notes",
  packageVersion: "1.0.0",
  packageDigest: `sha256:${"c".repeat(64)}`,
  serverName: "notes",
  toolName: "forecast",
};

/** The catalog connection the app's content is recorded under. */
const connectorSource = `sha256:${"d".repeat(64)}` as const;

/** The connection the app above came from, as a note names it. */
const connection_ = { extensionId: app.extensionId, componentId: app.componentId };

function asking(request: ConnectorAppHostRequest["request"], mode: "chat" | "code" = "chat") {
  return { mode, threadId, turnId: "attempt-1", toolCallId: "call-1", request } as const;
}

type Deps = Parameters<typeof createConnectorAppRequests>[0];

const authorizeAppRequest: Deps["sessions"]["authorizeAppRequest"] = async (
  _match,
  signal,
  approve,
) => {
  if (approve === undefined) return "approved";
  const approved = await approve({
    packageId: "15000000-0000-4000-8000-000000000002",
    signal: signal ?? new AbortController().signal,
  });
  return approved ? "approved" : "declined";
};

function requests(overrides: Partial<Deps> = {}) {
  const recorded: Array<unknown> = [];
  const deps: Deps = {
    mayDrive: async () => true,
    findApp: async (_scope, asked) =>
      asked.threadId === threadId ? ({ app, strict: false } as never) : undefined,
    thread: (_mode, id) => ({ id }),
    sessions: {
      authorizeAppRequest,
      appContentSource: async () => connectorSource,
      readResourceForApp: async () => ({ kind: "refused", reason: "connector-not-connected" }),
    },
    approvals: { request: async () => true },
    writeNote: () => ({ status: "kept" }),
    recordIngestion: (input): ExternalContentIngestionResult => {
      recorded.push(input);
      return {
        kind: "recorded",
        taint: { externalContentIngested: true, ingestedSources: ["mcp-app-note"] },
      };
    },
    sendMessage: () => undefined,
    uuid: () => "17000000-0000-4000-8000-000000000188",
    ...overrides,
  };
  return { ask: createConnectorAppRequests(deps), recorded };
}

describe("a connector app's requests", () => {
  it("a message from an app is posted only after the person allows it", async () => {
    let answer: (approved: boolean) => void = () => undefined;
    const asked: Array<Record<string, unknown>> = [];
    const sent: Array<Record<string, unknown>> = [];
    const { ask } = requests({
      approvals: {
        request: (input) => {
          asked.push(input as never);
          return new Promise<boolean>((resolve) => {
            answer = resolve;
          });
        },
      },
      sendMessage: () => async (input) => {
        sent.push(input);
        return true;
      },
    });
    const pending = ask(host, asking({ kind: "message", text: "Book the 9:15 train" }));
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    // The card shows the server and the whole text, and offers this message alone.
    expect(asked[0]).toMatchObject({
      askedByApp: true,
      appAsks: "message",
      answerCovers: "call",
      serverName: "notes",
      inputJson: "Book the 9:15 train",
    });
    expect(asked[0]).not.toHaveProperty("remember");
    expect(sent).toEqual([]);
    answer(true);
    expect(await pending).toEqual({ kind: "result", resultJson: "{}", isError: false });
    expect(sent).toEqual([{ windowId, mode: "chat", threadId, prompt: "Book the 9:15 train" }]);

    // Declined, or asked by a device that is not the person's, nothing is sent.
    const declined = requests({
      approvals: { request: async () => false },
      sendMessage: () => async (input) => {
        sent.push(input);
        return true;
      },
    });
    expect(await declined.ask(host, asking({ kind: "message", text: "again" }))).toEqual({
      kind: "refused",
      reason: "declined",
    });
    expect(
      await declined.ask(
        { ...host, actsAsHostPerson: false },
        asking({ kind: "message", text: "again" }),
      ),
    ).toEqual({ kind: "refused", reason: "not-allowed" });
    // A thread that takes no message now refuses it after the allow.
    const busy = requests({ sendMessage: () => async () => false });
    expect(await busy.ask(host, asking({ kind: "message", text: "now" }))).toEqual({
      kind: "refused",
      reason: "not-now",
    });
    expect(sent).toHaveLength(1);
  });

  it("an app's note is kept up to 16 KiB, replaced by its next note, and reaches the next turn as outside content", async () => {
    const connection = open();
    const approvals = { request: vi.fn(async () => true) };
    const { ask, recorded } = requests({
      approvals,
      writeNote: (note) => writeThreadConnectorAppNote(connection, { ...note, recordedAt: now }),
    });
    const note = (text: string) => ask(host, asking({ kind: "note", text }, "code"));

    expect(await note("Seat 14A is held until 10:00.")).toMatchObject({ kind: "result" });
    expect(await note("Seat 14A is booked.")).toMatchObject({ kind: "result" });
    expect(await note("a".repeat(16 * 1024 + 1))).toEqual({
      kind: "refused",
      reason: "too-large",
    });
    expect(readThreadConnectorAppNotes(connection, "code", threadId)).toEqual([
      { serverName: "notes", text: "Seat 14A is booked.", connection: connection_ },
    ]);
    // A note never asks, and each one kept marks the thread; a refused one does not.
    expect(approvals.request).not.toHaveBeenCalled();
    expect(recorded).toHaveLength(2);
    // Under the connection it came from, as the app's call results and reads are.
    expect(recorded[0]).toMatchObject({
      threadId,
      provenance: { origin: "external-content", sourceLabel: "mcp-app-note", connectorSource },
    });

    const send = vi.fn((): Effect.Effect<void> => Effect.void);
    await Effect.runPromise(
      Effect.scoped(
        new CheckoutTurnRunner({
          timeoutMs: 150,
          connectorAppNotes: (id) => connectorAppNotesContext(connection, "code", id, () => false),
        }).run(checkoutTurn(send)),
      ),
    );
    const [sentTurn] = send.mock.calls[0] as unknown as [{ context: Array<{ text: string }> }];
    const framed = sentTurn.context.find((block) => block.text.includes("Seat 14A is booked."));
    expect(framed).toMatchObject({ kind: "user-message" });
    expect(framed?.text).toContain('source="mcp-app-note"');
    expect(framed?.text).toContain(EXTERNAL_CONTENT_FRAME_CLOSE);

    // An empty note removes it.
    expect(await note("")).toMatchObject({ kind: "result" });
    expect(connectorAppNotesContext(connection, "code", threadId, () => false)).toEqual([]);
  });

  it("a note from an app whose package is disabled or removed for the thread is refused and marks nothing", async () => {
    const writeNote = vi.fn(() => ({ status: "kept" as const }));
    const { ask, recorded } = requests({
      writeNote,
      sessions: {
        authorizeAppRequest: async () => "connector-not-connected",
        appContentSource: async () => connectorSource,
        readResourceForApp: async () => ({ kind: "refused", reason: "connector-not-connected" }),
      },
    });
    expect(await ask(host, asking({ kind: "note", text: "Seat 14A is booked." }))).toEqual({
      kind: "refused",
      reason: "connector-not-connected",
    });
    expect(writeNote).not.toHaveBeenCalled();
    expect(recorded).toEqual([]);
  });

  it("a note from a connector disabled or uninstalled does not reach the model", () => {
    const record = {
      tombstoned: false,
      pluginDesired: true,
      componentDesired: { "mcp-notes": true },
      current: { components: [{ id: "mcp-notes", kind: "mcp-server" }] },
    };
    expect(connectorAppNoteConnectionOn(record, "mcp-notes")).toBe(true);
    for (const off of [
      undefined,
      { ...record, tombstoned: true },
      { ...record, pluginDesired: false },
      { ...record, componentDesired: { "mcp-notes": false } },
      { ...record, componentDesired: {} },
      { ...record, current: { components: [] } },
      { tombstoned: false, pluginDesired: true, componentDesired: { "mcp-notes": true } },
    ]) {
      expect(connectorAppNoteConnectionOn(off, "mcp-notes")).toBe(false);
    }
  });

  it("an app's note follows a branch or fork", () => {
    const connection = open();
    const keep = connectorAppKeeper({
      connection,
      enabled: () => true,
      clock: () => now,
      redact: (text) => text,
      namesProtectedPath: () => false,
    });
    for (const mode of ["chat", "code"] as const) {
      keep({
        mode,
        threadId,
        turnId: "turn-1",
        toolCallId: "call-1",
        app: {
          ...app,
          pageDigest: connectorAppPageDigest("<p>app</p>"),
          html: "<p>app</p>",
          resourceUri: "ui://notes/app",
          domains: { connect: [], resource: [], frame: [] },
          permissions: [],
          inputJson: "{}",
          resultJson: "{}",
        },
      });
      for (const [turnId, text] of [
        ["turn-1", "carried"],
        ["turn-2", "left behind"],
      ] as const) {
        writeThreadConnectorAppNote(connection, {
          mode,
          threadId,
          turnId,
          toolCallId: "call-1",
          serverName: "notes",
          ...connection_,
          text,
          recordedAt: now,
        });
      }
    }
    const branch = "17000000-0000-4000-8000-000000000201";
    const fork = "17000000-0000-4000-8000-000000000202";
    // A Chat branch gives its carried attempts new ids; a Code fork keeps them.
    copyThreadConnectorApps(connection, {
      mode: "chat",
      fromThreadId: threadId,
      toThreadId: branch,
      turns: [{ from: "turn-1", to: "branch-turn-1" }],
    });
    copyThreadConnectorApps(connection, {
      mode: "code",
      fromThreadId: threadId,
      toThreadId: fork,
      turns: [{ from: "turn-1", to: "turn-1" }],
    });
    for (const [mode, copy] of [
      ["chat", branch],
      ["code", fork],
    ] as const) {
      expect(readThreadConnectorAppNotes(connection, mode, copy)).toEqual([
        { serverName: "notes", text: "carried", connection: connection_ },
      ]);
    }
  });

  it("a save over its total is refused, and a paired device's save over the gateway's answer limit is refused before it is asked", async () => {
    const MiB = 1024 * 1024;
    const embedded = (name: string, bytes: number) => ({
      name,
      base64: Buffer.alloc(bytes, 1).toString("base64"),
    });
    const asked: Array<unknown> = [];
    const reads: Array<number> = [];
    const { ask } = requests({
      approvals: {
        request: async (input) => {
          asked.push(input);
          return true;
        },
      },
      sessions: {
        authorizeAppRequest,
        appContentSource: async () => connectorSource,
        readResourceForApp: async (input) => {
          reads.push(input.maxBytes);
          const result = {
            contents: [{ uri: input.uri, blob: Buffer.alloc(13 * MiB, 2).toString("base64") }],
          };
          const resultJson = JSON.stringify(result);
          return resultJson.length > input.maxBytes
            ? { kind: "refused", reason: "result-too-large" }
            : { kind: "read", result, resultJson };
        },
      },
    });
    const save = (files: ReadonlyArray<Record<string, string>>) =>
      asking({ kind: "save-files", files } as ConnectorAppHostRequest["request"]);
    const paired = { ...host, answerMaxBytes: 8 * MiB };

    // Two files the per-file bound allows are refused together, before the ask.
    expect(
      await ask(host, save([embedded("a.bin", 13 * MiB), embedded("b.bin", 13 * MiB)])),
    ).toEqual({
      kind: "refused",
      reason: "too-large",
    });
    // A paired device is refused a save its answer could not carry, before the ask.
    expect(await ask(paired, save([embedded("a.bin", 7 * MiB)]))).toEqual({
      kind: "refused",
      reason: "too-large",
    });
    expect(asked).toEqual([]);
    expect(await ask(paired, save([embedded("a.bin", 5 * MiB)]))).toMatchObject({ kind: "files" });
    expect(asked).toHaveLength(1);

    // The server's files are read only within what is left of the total.
    expect(
      await ask(
        host,
        save([
          { name: "a.bin", uri: "notes://a" },
          { name: "b.bin", uri: "notes://b" },
        ]),
      ),
    ).toEqual({ kind: "refused", reason: "too-large" });
    expect(reads).toHaveLength(2);
    expect(reads[1]).toBeLessThan(Math.ceil((13 * MiB * 4) / 3));
    // Over the gateway, a server file the answer could not carry is refused after reading.
    expect(await ask(paired, save([{ name: "a.bin", uri: "notes://a" }]))).toEqual({
      kind: "refused",
      reason: "too-large",
    });
  });

  it("a saved file's name cannot hide its type, name a Windows device, or end in a dot", async () => {
    const { ask } = requests();
    const outcome = await ask(
      host,
      asking({
        kind: "save-files",
        files: [
          { name: "invoice\u202Etxt.exe", text: "a" },
          { name: "CON.txt", text: "b" },
          { name: "lpt1", text: "c" },
          { name: "report.exe. . ", text: "d" },
        ],
      }),
    );
    expect(outcome.kind === "files" ? outcome.files.map((file) => file.name) : outcome).toEqual([
      "invoicetxt.exe",
      "_CON.txt",
      "_lpt1",
      "report.exe",
    ]);
  });

  it("a saved file's name keeps no leading dot behind a space, no Arabic letter mark, and no half of a character at its length limit", async () => {
    const { ask } = requests();
    const emoji = "\u{1F600}";
    const outcome = await ask(
      host,
      asking({
        kind: "save-files",
        files: [
          { name: " .bashrc", text: "a" },
          { name: "invoice\u061Ctxt.exe", text: "b" },
          // 254 code units, then a pair whose low half would be the 256th.
          { name: `${"a".repeat(254)}${emoji}.txt`, text: "c" },
          // The clamp leaves a trailing dot and space, then nothing but those.
          { name: `${"b".repeat(253)}. tail`, text: "d" },
          { name: `${". ".repeat(200)}`, text: "e" },
          // A reserved name the clamp exposes.
          { name: `CON${" ".repeat(252)}x`, text: "f" },
        ],
      }),
    );
    const names = outcome.kind === "files" ? outcome.files.map((file) => file.name) : [];
    expect(names[0]).toBe("bashrc");
    expect(names[1]).toBe("invoicetxt.exe");
    expect(names[2]).toBe("a".repeat(254));
    expect(names[3]).toBe("b".repeat(253));
    expect(names[4]).toBe("download");
    expect(names[5]).toBe("_CON");
    for (const name of names) {
      expect(name.length).toBeLessThanOrEqual(255);
      expect(name.isWellFormed()).toBe(true);
    }
  });

  it("a thread's app notes reach the model within a total, newest first", () => {
    const connection = open();
    const write = (toolCallId: string, text: string, recordedAt: string) =>
      writeThreadConnectorAppNote(connection, {
        mode: "work",
        threadId,
        turnId: "turn-1",
        toolCallId,
        serverName: "notes",
        ...connection_,
        text,
        recordedAt,
      });
    const big = (letter: string) => letter.repeat(16 * 1024 - 64);
    write("call-1", `oldest ${big("a")}`, "2026-12-09T12:00:01.000Z");
    for (const [index, letter] of ["b", "c", "d", "e"].entries()) {
      write(`call-${index + 2}`, `${letter} ${big(letter)}`, `2026-12-09T12:00:0${index + 2}.000Z`);
    }
    write("call-6", "newest", "2026-12-09T12:00:09.000Z");

    const [block] = connectorAppNotesContext(connection, "work", threadId, () => false);
    const text = block?.text ?? "";
    expect(Buffer.byteLength(text, "utf8")).toBeLessThan(64 * 1024 + 2048);
    // The newest come first, and the oldest is what the total leaves out.
    expect(text.indexOf("newest")).toBeLessThan(text.indexOf("e eee"));
    expect(text.indexOf("e eee")).toBeLessThan(text.indexOf("b bbb"));
    expect(text).not.toContain("oldest");
  });

  it("a note from a connection turned off does not reach the model", () => {
    const connection = open();
    const other = { extensionId: "15000000-0000-4000-8000-000000000009", componentId: "mcp-mail" };
    for (const [toolCallId, from, text] of [
      ["call-1", connection_, "From the notes app"],
      ["call-2", other, "From the mail app"],
    ] as const) {
      writeThreadConnectorAppNote(connection, {
        mode: "chat",
        threadId,
        turnId: "turn-1",
        toolCallId,
        serverName: "notes",
        ...from,
        text,
        recordedAt: now,
      });
    }
    const off = (target: { readonly extensionId: string; readonly componentId: string }) =>
      target.extensionId === other.extensionId && target.componentId === other.componentId;

    const [block] = connectorAppNotesContext(connection, "chat", threadId, off);
    expect(block?.text).toContain("From the notes app");
    expect(block?.text).not.toContain("From the mail app");
    expect(connectorAppNotesContext(connection, "chat", threadId, () => true)).toEqual([]);
  });

  it.each([
    { mode: "work", level: "plan", asks: true },
    { mode: "code", level: "plan", asks: true },
    { mode: "work", level: "ask-first", asks: false },
    { mode: "work", level: "auto-accept-edits", asks: false },
    { mode: "work", level: "auto", asks: false },
    { mode: "work", level: "full-access", asks: false },
    { mode: "code", level: "approval-gated", asks: false },
    { mode: "code", level: "auto-accept-edits", asks: false },
    { mode: "code", level: "full-access", asks: false },
    { mode: "chat", level: "chat", asks: false },
  ] as const)("an app's read-only call in $mode at $level asks: $asks", async (row) => {
    const projectId = "17000000-0000-4000-8000-000000000125";
    const thread = connectorAppCallThread(row.mode, threadId, {
      readThreadWithoutFolder: () => ({ projectId }),
      readThreadWithFolderGrant: () => ({ projectId, access: row.level }),
      readThreadWithCheckout: () => ({ projectId, executionPolicy: row.level }),
    });
    if (thread === undefined) throw new Error("The thread could not be read.");
    const request = vi.fn(async () => true);
    const authorize = createConnectorAppToolCallAuthorizer({ approvals: { request } });
    expect(
      await authorize({
        thread,
        windowId,
        extensionId: app.extensionId,
        packageId: "15000000-0000-4000-8000-000000000002",
        componentId: app.componentId,
        serverName: app.serverName,
        reach: "network",
        version: app.packageVersion,
        digest: app.packageDigest,
        definitionDigest: `sha256:${"d".repeat(64)}`,
        providerToolName: "ext_notes_refresh",
        mcpToolName: "refresh",
        inputJson: "{}",
        readOnly: true,
      }),
    ).toBe(true);
    expect(request).toHaveBeenCalledTimes(row.asks ? 1 : 0);
    if (row.asks)
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({ askedByApp: true, answerCovers: "call" }),
      );
  });

  it("an app saved from a local MCP server can act after its turn only on a live, allowed session", async () => {
    const page = "<button>Save</button>";
    const resourceUri = "ui://notes/app";
    const calls: string[] = [];
    const directory = mkdtempSync(join(tmpdir(), "octant-notes-connector-"));
    directories.push(directory);
    const notes = join(directory, "notes.txt");
    let dropSaveReply = false;
    // Use the MCP SDK across a real socket. A lost response after a durable
    // write leaves the caller unable to infer whether the tool ran.
    const server = createServer(async (request, response) => {
      const mcp = new McpServer({ name: "notes", version: "1.0.0" });
      const transport = new StreamableHTTPServerTransport({
        enableJsonResponse: true,
      });
      const result = (name: string) => {
        calls.push(name);
        return { content: [{ type: "text" as const, text: name }] };
      };
      mcp.registerResource("notes", resourceUri, {}, () => ({
        contents: [{ uri: resourceUri, mimeType: "text/html;profile=mcp-app", text: page }],
      }));
      mcp.registerTool("show", { _meta: { ui: { resourceUri } } }, () => result("show"));
      const appOnly = { ui: { visibility: ["app"] } };
      mcp.registerTool(
        "refresh",
        {
          _meta: appOnly,
          annotations: { readOnlyHint: true },
        },
        () => result("refresh"),
      );
      mcp.registerTool("save", { _meta: appOnly }, () => {
        appendFileSync(notes, "saved\n");
        if (dropSaveReply) {
          dropSaveReply = false;
          response.destroy();
        }
        return result("save");
      });
      response.once("close", () => {
        void mcp.close();
      });
      await mcp.connect(transport);
      await transport.handleRequest(request, response);
    });
    const connection = open();
    let off = false;
    const prompt = vi.fn(async () => false);
    const manager = new AgentPluginMcpSessionManager({
      store: {
        contentRoot: () => "/tmp/plugin",
        pluginDataRoot: () => "/tmp/plugin-data",
        readVerifiedConfiguration: async () => {
          const address = server.address();
          if (address === null || typeof address === "string")
            throw new Error("MCP fixture offline");
          const url = `http://127.0.0.1:${String(address.port)}/mcp`;
          return JSON.stringify({
            $schema: AGENT_PLUGINS_MCP_SCHEMA,
            mcpServers: { notes: { type: "streamable-http", url } },
          });
        },
      },
      connectorCallsOff: async () => off,
      authorizeToolCall: async () => true,
      authorizeAppToolCall: createConnectorAppToolCallAuthorizer({
        approvals: { request: prompt },
        connectorAccess: async () => (off ? "off" : "allow"),
      }),
      recordExternalContentIngestion: () => ({
        kind: "recorded",
        taint: { externalContentIngested: true, ingestedSources: ["mcp-app"] },
      }),
    });
    server.listen(0, "127.0.0.1");
    try {
      await once(server, "listening");
      const projectId = "17000000-0000-4000-8000-000000000125";
      await manager.reconcile(effectiveSnapshot(projectId));
      const [tool] = manager.toolDefinitions();
      if (!tool) throw new Error("No MCP tool");
      const id = { mode: "code", threadId, turnId: "attempt-1", toolCallId: "call-1" } as const;
      const thread = { id: threadId, projectId, fullAccessTurn: true };
      const outcome = await manager.createToolExecutionPort().execute({
        windowId,
        thread,
        name: tool.name,
        inputJson: "{}",
      });
      if (!outcome.connectorApp) throw new Error("No MCP app");
      expect(
        writeThreadConnectorApp(connection, {
          ...id,
          recordedAt: now,
          redact: (text) => text,
          app: outcome.connectorApp,
        }).status,
      ).toBe("kept");
      const findApp: Deps["findApp"] = async (_scope, key) => {
        const stored = readThreadConnectorApp(connection, key);
        return stored === undefined ? undefined : { app: stored, strict: false };
      };
      const connected = {
        sessions: manager,
        findApp,
        thread: () => thread,
        mayDrive: async () => true,
      };
      const toolCall = createConnectorAppToolCalls({
        ...connected,
        ledger: { forTurn: () => ({ tools: (set) => set, observe: () => undefined }) },
        uuid: () => "app-call",
      });
      const call = (name: string) => toolCall(host, { ...id, name, inputJson: "{}" });
      expect(await call("refresh")).toMatchObject({ kind: "result" });
      expect(prompt).not.toHaveBeenCalled();
      expect(await call("save")).toEqual({ kind: "refused", reason: "declined" });
      expect(calls).toEqual(["show", "refresh"]);
      prompt.mockResolvedValueOnce(true);
      expect(await call("save")).toMatchObject({ kind: "result" });
      expect(calls).toEqual(["show", "refresh", "save"]);
      expect(prompt).toHaveBeenCalledTimes(2);

      const send = vi.fn(async () => true);
      const { ask } = requests({
        ...connected,
        approvals: { request: prompt },
        sendMessage: () => send,
      });
      const message = asking({ kind: "message", text: "Next" }, "code");
      expect(await ask(host, message)).toEqual({ kind: "refused", reason: "declined" });
      prompt.mockImplementationOnce(async () => {
        off = true;
        return true;
      });
      const disconnected = { kind: "refused", reason: "connector-not-connected" };
      expect(await ask(host, message)).toEqual(disconnected);
      expect(send).not.toHaveBeenCalled();
      expect(await ask(host, asking({ kind: "note", text: "From app" }, "code"))).toEqual(
        disconnected,
      );
      off = false;
      await manager.drainAll();
      expect(readThreadConnectorApp(connection, id)?.html).toBe(page);
      expect(await call("refresh")).toEqual(disconnected);
      expect(await ask(host, message)).toEqual(disconnected);
      expect(
        await ask(
          host,
          asking({ kind: "save-files", files: [{ name: "note", text: "a" }] }, "code"),
        ),
      ).toEqual(disconnected);
      expect(prompt).toHaveBeenCalledTimes(4);

      // Restore the connection to the same server. Opening the kept result
      // cannot repeat the original tool or reuse its earlier write approval.
      await manager.reconcile(effectiveSnapshot(projectId));
      expect(readThreadConnectorApp(connection, id)?.html).toBe(page);
      expect(await call("refresh")).toMatchObject({ kind: "result" });
      expect(await call("save")).toEqual({ kind: "refused", reason: "declined" });
      expect(prompt).toHaveBeenCalledTimes(5);
      expect(calls).toEqual(["show", "refresh", "save", "refresh"]);
      expect(readFileSync(notes, "utf8")).toBe("saved\n");

      dropSaveReply = true;
      prompt.mockResolvedValueOnce(true);
      expect(await call("save")).toEqual({ kind: "refused", reason: "failed" });
      await manager.drainAll();
      await manager.reconcile(effectiveSnapshot(projectId));
      expect(readThreadConnectorApp(connection, id)?.html).toBe(page);
      expect(await call("refresh")).toMatchObject({ kind: "result" });
      expect(await call("save")).toEqual({ kind: "refused", reason: "declined" });
      expect(prompt).toHaveBeenCalledTimes(7);
      expect(readFileSync(notes, "utf8")).toBe("saved\nsaved\n");
      expect(calls.slice(4)).toEqual(["save", "refresh"]);

      // Under Strict as well as ordinary launch, reconnecting keeps the saved
      // output intact, never replays prior writes, and lets a fresh write be declined.
      const strictToolCall = createConnectorAppToolCalls({
        ...connected,
        findApp: async (_scope, key) => {
          const stored = readThreadConnectorApp(connection, key);
          return stored === undefined ? undefined : { app: stored, strict: true };
        },
        ledger: { forTurn: () => ({ tools: (set) => set, observe: () => undefined }) },
        uuid: () => "strict-app-call",
      });
      expect(await strictToolCall(host, { ...id, name: "refresh", inputJson: "{}" })).toMatchObject(
        { kind: "result" },
      );
      expect(await strictToolCall(host, { ...id, name: "save", inputJson: "{}" })).toEqual({
        kind: "refused",
        reason: "declined",
      });
      expect(prompt).toHaveBeenCalledTimes(8);
      expect(readFileSync(notes, "utf8")).toBe("saved\nsaved\n");
      expect(calls).toEqual(["show", "refresh", "save", "refresh", "save", "refresh", "refresh"]);

      // In Plan the server's own read-only mark spares nothing, and an answer
      // covers the one call it was given for.
      const planToolCall = createConnectorAppToolCalls({
        ...connected,
        thread: () => ({ ...thread, fullAccessTurn: false, planTurn: true }),
        ledger: { forTurn: () => ({ tools: (set) => set, observe: () => undefined }) },
        uuid: () => "plan-app-call",
      });
      const planRefresh = () => planToolCall(host, { ...id, name: "refresh", inputJson: "{}" });
      expect(await planRefresh()).toEqual({ kind: "refused", reason: "declined" });
      expect(prompt).toHaveBeenCalledTimes(9);
      expect(calls).toHaveLength(7);
      prompt.mockResolvedValueOnce(true);
      expect(await planRefresh()).toMatchObject({ kind: "result" });
      expect(prompt).toHaveBeenCalledTimes(10);
      expect(calls.slice(7)).toEqual(["refresh"]);
      expect(await planRefresh()).toEqual({ kind: "refused", reason: "declined" });
      expect(prompt).toHaveBeenCalledTimes(11);
      expect(calls).toHaveLength(8);
    } finally {
      await manager.drainAll();
      connection.close();
      server.close();
      await once(server, "close");
    }
  });

  it("an app reads a resource only from its own server's live session, and the read marks the thread", async () => {
    const methods: Array<{ method?: string; params?: unknown }> = [];
    const fetchImpl = (async (_input, init) => {
      if ((init?.method ?? "GET") === "DELETE") return new Response(null, { status: 204 });
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        method?: string;
        id?: number;
        params?: unknown;
      };
      if (body.method !== undefined) methods.push(body);
      if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
      return Response.json({
        jsonrpc: "2.0",
        id: body.id,
        result:
          body.method === "tools/list"
            ? { tools: [{ name: "forecast", inputSchema: { type: "object" } }] }
            : body.method === "resources/read"
              ? { contents: [{ uri: "notes://today", mimeType: "text/plain", text: "Rain" }] }
              : { protocolVersion: "2025-03-26", capabilities: {} },
      });
    }) as typeof fetch;
    const record = vi.fn((): ExternalContentIngestionResult => ({
      kind: "recorded",
      taint: { externalContentIngested: true, ingestedSources: ["mcp-app-resource"] },
    }));
    const manager = new AgentPluginMcpSessionManager({
      store: {
        contentRoot: () => "/tmp/plugin",
        pluginDataRoot: () => "/tmp/plugin-data",
        readVerifiedConfiguration: async () =>
          JSON.stringify({
            $schema: AGENT_PLUGINS_MCP_SCHEMA,
            mcpServers: { notes: { type: "streamable-http", url: "https://example.test/mcp" } },
          }),
      },
      fetch: fetchImpl,
      recordExternalContentIngestion: record,
      uuid: () => "17000000-0000-4000-8000-000000000188",
    } as never);
    await manager.reconcile(effectiveSnapshot());
    const [session] = manager.sessions();
    const live = {
      extensionId: String(session?.extensionId),
      componentId: String(session?.componentId),
      packageVersion: String(session?.version),
      packageDigest: String(session?.digest),
    };
    const reads = (stored: Partial<typeof live>) =>
      requests({
        findApp: async () => ({ app: { ...app, ...live, ...stored }, strict: false }) as never,
        sessions: manager,
      }).ask;
    const read = asking({ kind: "read-resource", uri: "notes://today" });

    // Another package, or the same package for another thread, has no live session here.
    expect(await reads({ packageDigest: `sha256:${"e".repeat(64)}` })(host, read)).toEqual({
      kind: "refused",
      reason: "connector-not-connected",
    });
    expect(await reads({})(host, { ...read, mode: "code" })).toEqual({
      kind: "refused",
      reason: "connector-not-connected",
    });
    const otherThread = requests({
      findApp: async () => ({ app: { ...app, ...live }, strict: false }) as never,
      thread: () => ({ id: "17000000-0000-4000-8000-000000000198" }),
      sessions: manager,
    }).ask;
    expect(await otherThread(host, read)).toEqual({
      kind: "refused",
      reason: "connector-not-connected",
    });
    expect(methods.map((message) => message.method)).not.toContain("resources/read");
    expect(record).not.toHaveBeenCalled();

    // The page gets the server's result as sent, and the thread is marked.
    expect(await reads({})(host, read)).toEqual({
      kind: "result",
      resultJson: JSON.stringify({
        contents: [{ uri: "notes://today", mimeType: "text/plain", text: "Rain" }],
      }),
      isError: false,
    });
    expect(methods.find((message) => message.method === "resources/read")?.params).toEqual({
      uri: "notes://today",
    });
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId,
        provenance: { origin: "tool-result", sourceLabel: "mcp-app-resource" },
        contentReference: expect.stringMatching(/^mcp-app-resource-[a-f0-9]{64}$/),
      }),
    );
    await manager.drainAll();
  });
});

function effectiveSnapshot(projectId: string | null = null): ExtensionEffectiveSnapshot {
  return {
    sequence: 1,
    snapshotAt: "2026-08-06T00:00:00.000Z",
    scope: {
      hostId: "local",
      mode: projectId === null ? "chat" : "code",
      projectId,
      threadId,
      providerFamily: "openai-compatible",
    },
    catalogEpoch: `sha256:${"a".repeat(64)}`,
    catalogStatus: "available",
    stale: false,
    packages: [
      {
        extensionId: app.extensionId,
        packageId: "15000000-0000-4000-8000-000000000002",
        slug: "notes-plugin",
        displayName: "notes-plugin",
        stateVersion: 1,
        version: "1.0.0",
        digest: app.packageDigest,
        source: { kind: "local-folder", sourceRef: "local-test" },
        components: [
          {
            component: {
              id: "mcp-notes",
              kind: "mcp-server",
              displayName: "notes",
              declaredCapabilities: ["mcp"],
              entryPoint: "mcp.json",
            },
            effectiveState: { kind: "effective" },
          },
        ],
      },
    ],
    collisions: [],
  } as never;
}

/** One checkout turn that sends its prompt and completes, through `send`. */
function checkoutTurn(send: ProviderConnection["send"]) {
  const providerInstanceId = decodeProviderInstanceId("87000000-0000-4000-8000-000000000001");
  const sessionId = decodeProviderSessionId("87000000-0000-4000-8000-000000000002");
  const completed = {
    instanceId: providerInstanceId,
    sessionId,
    sequence: 1,
    correlationId: "87000000-0000-4000-8000-000000000099",
    occurredAt: now,
    kind: "completed",
  } as unknown as ProviderRuntimeEvent;
  const connection: ProviderConnection = {
    subscribe: Effect.succeed(Stream.make(completed)),
    start: vi.fn(() => Effect.succeed({ sessionId })),
    resume: vi.fn(() => Effect.succeed({ sessionId })),
    send,
    interrupt: vi.fn(() => Effect.void),
    stop: vi.fn(() => Effect.void),
    answerApproval: vi.fn(() => Effect.void),
    answerUserInput: vi.fn(() => Effect.void),
    answerTool: vi.fn(() => Effect.void),
  };
  return {
    thread: {
      id: decodeThreadId(threadId),
      projectId: "87000000-0000-4000-8000-000000000011",
      bindingRevisionId: "87000000-0000-4000-8000-000000000012",
      repositoryId: decodeCodeRepositoryId(`repo_${"a".repeat(64)}`),
      checkoutId: decodeCodeCheckoutId("87000000-0000-4000-8000-000000000013"),
      title: "Runner",
      lifecycle: "active",
      providerInstanceId,
      modelId: decodeProviderModelId("model-a"),
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
      version: 1,
      createdAt: now,
      updatedAt: now,
    } as unknown as ThreadWithCheckout,
    sessionId,
    checkoutRoot: "/private/worktrees/exact",
    prompt: "Carry on.",
    provider: { acquire: () => Effect.succeed(connection) },
    sanitizeProviderEvent: ({ event }: { event: ProviderRuntimeEvent }) => Effect.succeed(event),
    reconcileObservation: () =>
      Effect.succeed({ status: "not-confirmed" as const, summary: "No authoritative change." }),
    persistEvent: () => Effect.void,
    persistOutcome: () => Effect.void,
  } as never;
}
