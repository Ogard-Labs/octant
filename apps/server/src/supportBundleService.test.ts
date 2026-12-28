import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { decodeProviderInstance, decodeProviderObservedState } from "@octant/contracts";
import { SUPPORT_BUNDLE_SECTIONS } from "@octant/domain";
import { randomUUID } from "node:crypto";
import { BrowserPageSessions } from "./browser/browserPageSessions";
import { Journal } from "./persistence/journal";
import { applyMigrations, MIGRATIONS } from "./persistence/migrations";
import { createPhase1RuntimeRegistries } from "./persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "./persistence/sqlitePort";
import { recordDiagnosticsFailureIncident } from "./diagnosticsExportService";
import { OCTANT_LOCAL_ACTOR_ID } from "./shellService";
import { holdSecretValue, noteIssuedSecret } from "./process/secretRedaction";
import {
  exportSupportBundle,
  previewSupportBundle,
  type SupportBundleSources,
} from "./supportBundleService";

const HOME = "/Users/ada";
const SEEDED_KEY = "sk-proj-abcdefghijklmnopqrstuvwxyz0123456789";
const MESSAGE_BODY = "please summarise the Q3 layoff plan for Ada";
const NOW = "2026-10-31T10:00:00.000Z";

const directories: Array<string> = [];
afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function store(): { readonly connection: SqliteConnection; readonly journal: Journal } {
  const directory = mkdtempSync(join(tmpdir(), "octant-support-bundle-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "octant.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => NOW);
  const runtime = createPhase1RuntimeRegistries();
  return {
    connection,
    journal: new Journal({
      connection,
      registry: runtime.events,
      projections: runtime.projections,
      clock: () => NOW,
    }),
  };
}

const CLAUDE_ID = "80000000-0000-4000-8000-000000000001";
const instances = [
  decodeProviderInstance({
    id: CLAUDE_ID,
    displayName: `Provider for ${MESSAGE_BODY}`,
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
    driverKind: "codex",
    configuration: { kind: "codex-cli", binaryPath: `${HOME}/bin/codex` },
  }),
  decodeProviderInstance({
    id: "80000000-0000-4000-8000-000000000002",
    displayName: "Off",
    enabled: false,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
    driverKind: "opencode",
    configuration: { kind: "opencode-cli", binaryPath: `${HOME}/bin/opencode` },
  }),
];
const observed = [
  decodeProviderObservedState({
    instanceId: CLAUDE_ID,
    readiness: "ready",
    processState: "running",
    detectedVersion: "2.1.211",
    models: [],
    capabilities: Object.fromEntries(
      [
        "streaming",
        "resume",
        "interruption",
        "approvals",
        "userQuestions",
        "reasoning",
        "usage",
        "toolActivity",
        "fileChanges",
        "diffs",
        "taskProgress",
        "nativeChildAgents",
        "nativeAttachments",
        "nativeWebResearch",
        "appManagedTools",
        "citations",
        "harnessAutoReview",
      ].map((name) => [name, "supported"]),
    ),
    message: `Signed in as ada, token ${SEEDED_KEY}`,
    observedAt: NOW,
  }),
];

function sources(
  base: ReturnType<typeof store>,
  overrides: Partial<SupportBundleSources> = {},
): SupportBundleSources {
  return {
    connection: base.connection,
    journal: base.journal,
    octantVersion: "0.9.0-test",
    homeDirectories: [HOME],
    clock: () => NOW,
    idGenerator: () => "00000000-0000-4000-8000-0000000000b1",
    eventIdGenerator: () => "00000000-0000-4000-8000-0000000000e1",
    providers: () => ({ instances, observed }),
    readHostLog: async () => [
      {
        timestamp: "2026-10-31T09:59:00.000Z",
        level: "error",
        event: "provider.failed",
        message: `Refused with api_key=${SEEDED_KEY} opening ${HOME}/Dev/private-plan/notes.md`,
      },
    ],
    readCrashRecords: async () => [
      {
        recordedAt: "2026-10-31T09:58:00.000Z",
        process: "host",
        exitReason: "signal SIGKILL",
        lastLines: [`opening ${HOME}/Dev/private-plan/store.db with token=${SEEDED_KEY}`],
      },
    ],
    checkoutSettings: () => undefined,
    checkoutThreadPolicies: () => ["approval-gated", "approval-gated", "full-access"],
    platformCapabilities: ["platform:sandbox-exec"],
    hostDiagnostics: () => ({
      identity: { hostId: "h", instanceId: "i", endpoint: "e", serviceMode: "foreground" },
      version: { server: "0.9.0-test", wire: "1" },
      store: { state: "ready", integrity: "ok" },
      replay: { journalHead: 1, projections: 1 },
      clients: { connected: 1 },
      capabilities: ["local-loopback"],
      work: { active: 0, attentionRequired: false },
      uptimeSeconds: 120,
    }),
    hostHealth: () => ({
      slowStatementCount: 0,
      slowStatementWorstMs: 0,
      eventLoopLagCount: 0,
      eventLoopLagWorstMs: 0,
    }),
    ...overrides,
  };
}

function seedJournalWithMessageBody(base: ReturnType<typeof store>): void {
  recordDiagnosticsFailureIncident(
    {
      correlationId: "00000000-0000-4000-8000-000000000001" as never,
      domain: "provider",
      failureCode: "provider-failed" as never,
      observedAt: NOW,
    },
    { journal: base.journal, eventIdGenerator: () => "00000000-0000-4000-8000-0000000000fe" },
  );
  // A real journal row carries the person's text in its payload; the bundle
  // must read the event's name and time and never the payload column.
  base.connection
    .prepare("UPDATE event_journal SET payload_json = ?")
    .run(JSON.stringify({ text: MESSAGE_BODY, token: SEEDED_KEY, path: `${HOME}/Dev/x` }));
}

function filesOf(outcome: Awaited<ReturnType<typeof exportSupportBundle>>) {
  if (outcome.kind !== "exported") throw new Error("expected an exported bundle");
  return outcome.files;
}

describe("exportSupportBundle and Browser session records", () => {
  it("names the Browser session events and nothing that identifies a page, a thread, a Project or a profile", async () => {
    const base = store();
    const pageId = "b0000000-0000-4000-8000-0000000000e1";
    const threadId = "b0000000-0000-4000-8000-0000000000e2";
    const projectId = "b0000000-0000-4000-8000-0000000000e3";
    const accountId = "b0000000-0000-4000-8000-0000000000e4";
    const sessions = new BrowserPageSessions({
      journal: base.journal,
      connection: base.connection,
      uuid: randomUUID,
      clock: () => NOW,
      actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
    });
    sessions.opened({
      pageId: pageId as never,
      threadId: threadId as never,
      windowId: "b0000000-0000-4000-8000-0000000000e5" as never,
      mode: "code",
      profileKind: "account",
      accountId: accountId as never,
      projectId: projectId as never,
    });
    sessions.ended(pageId, threadId, "closed-by-person");
    const files = filesOf(
      await exportSupportBundle({ destinationCategory: "downloads" }, sources(base)),
    );
    const everything = files.map((file) => file.contents).join("\n");
    expect(everything).toContain("browser.page-opened@1");
    expect(everything).toContain("browser.page-closed@1");
    for (const identifier of [pageId, threadId, projectId, accountId, "closed-by-person"]) {
      expect(everything).not.toContain(identifier);
    }
  });
});

describe("exportSupportBundle", () => {
  it("writes every listed section and journals the export by category without a path", async () => {
    const base = store();
    seedJournalWithMessageBody(base);
    const outcome = await exportSupportBundle({ destinationCategory: "downloads" }, sources(base));
    const files = filesOf(outcome);
    expect(files.map((file) => file.path)).toEqual([
      "readme.txt",
      ...SUPPORT_BUNDLE_SECTIONS.map((section) => section.file),
    ]);
    const byPath = (path: string) =>
      JSON.parse(files.find((file) => file.path === path)!.contents) as Record<string, any>;
    expect(byPath("versions.json").octant).toBe("0.9.0-test");
    expect(byPath("system.json").architecture).toBeTypeOf("string");
    expect(byPath("providers.json").enabled).toHaveLength(1);
    expect(byPath("providers.json").enabled[0]).toMatchObject({
      ref: "codex-1",
      readiness: "ready",
      detectedVersion: "2.1.211",
    });
    expect(byPath("providers.json").enabled[0].capabilities.streaming).toBe("supported");
    expect(byPath("providers.json").disabledCount).toBe(1);
    expect(byPath("host-log.json").lines[0].event).toBe("provider.failed");
    expect(byPath("crash-records.json").records[0]).toMatchObject({
      process: "host",
      exitReason: "signal SIGKILL",
    });
    expect(byPath("journal-events.json").events[0].name).toBe(
      "diagnostics.failure-incident-recorded@2",
    );
    expect(byPath("confinement.json").threadsByExecutionPolicy).toEqual({
      "approval-gated": 2,
      "full-access": 1,
    });
    expect(byPath("process.json").uptimeSeconds).toBe(120);

    const row = base.connection
      .prepare(
        "SELECT event_name AS name, occurred_at AS at, payload_json AS payload FROM event_journal WHERE event_name = ?",
      )
      .get("diagnostics.support-bundle-exported@1") as {
      name: string;
      at: string;
      payload: string;
    };
    expect(row.at).toBe(NOW);
    const recorded = JSON.parse(row.payload).receipt;
    expect(recorded.destinationCategory).toBe("downloads");
    expect(recorded.fileCount).toBe(files.length);
    expect(row.payload).not.toContain(MESSAGE_BODY);
    expect(row.payload).not.toContain(HOME);
    expect(row.payload).not.toContain("readiness");
  });

  it("never carries a seeded secret, a message body, or the full home path", async () => {
    const base = store();
    seedJournalWithMessageBody(base);
    const text = filesOf(
      await exportSupportBundle({ destinationCategory: "browser-download" }, sources(base)),
    )
      .map((file) => file.contents)
      .join("\n");
    expect(text).not.toContain(SEEDED_KEY);
    expect(text).not.toContain(MESSAGE_BODY);
    expect(text).not.toContain(HOME);
    expect(text).not.toContain("layoff");
    expect(text).toContain("~/Dev/private-plan/notes.md");
  });

  it("includes language-server lifecycle counts and redacted window/logMessage entries in Diagnostics", async () => {
    const base = store();
    const outcome = await exportSupportBundle(
      { destinationCategory: "downloads" },
      sources(base, {
        languageServerDiagnostics: () => ({
          running: 1,
          starts: 3,
          crashes: 1,
          refusals: [{ reason: "approval-required", count: 2 }],
          logs: [
            {
              timestamp: NOW,
              level: "warning",
              launchClass: "static",
              message: `indexer warned near ${HOME}/secret-repo with ${SEEDED_KEY}`,
            },
          ],
        }),
      }),
    );
    const files = filesOf(outcome);
    const byPath = (path: string) =>
      JSON.parse(files.find((file) => file.path === path)!.contents) as Record<string, any>;
    expect(byPath("process.json").languageServers).toEqual({
      running: 1,
      starts: 3,
      crashes: 1,
      refusals: { "approval-required": 2 },
    });
    const lsLog = byPath("host-log.json").lines.find(
      (line: { event?: string }) => line.event === "language-server.static.log",
    );
    expect(lsLog).toBeDefined();
    expect(lsLog.level).toBe("warning");
    expect(lsLog.message).not.toContain(HOME);
    expect(lsLog.message).not.toContain(SEEDED_KEY);
  });

  it("exports no fragments of a quoted multi-word secret spanning past the language-server log cutoff", async () => {
    const base = store();
    const { PassThrough } = await import("node:stream");
    const { LanguageServerConnection, MAX_LANGUAGE_SERVER_LOG_MESSAGE_LENGTH } =
      await import("./checkout/languageServerConnection");
    const fromServer = new PassThrough();
    const toServer = new PassThrough();
    const recorded: Array<{
      timestamp: string;
      level: "error" | "warning" | "info" | "log" | "debug";
      launchClass: "static";
      message: string;
    }> = [];
    const connection = new LanguageServerConnection({
      input: fromServer,
      output: toServer,
      requestDeadlineMs: 1_000,
      onViolation: () => undefined,
      onLogMessage: (entry) => recorded.push({ timestamp: NOW, launchClass: "static", ...entry }),
    });
    const secretBody = `canary-passphrase ${"middle-secret-word ".repeat(30)}final-cutoff-secret`;
    const body = Buffer.from(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "window/logMessage",
        params: {
          type: 1,
          message: `auth failed: password="${secretBody}" done`,
        },
      }),
      "utf8",
    );
    fromServer.write(
      Buffer.concat([Buffer.from(`Content-Length: ${body.byteLength}\r\n\r\n`), body]),
    );
    await new Promise((resolve) => setTimeout(resolve, 15));
    connection.close();
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.message).toContain("[redacted-credential]");

    const outcome = await exportSupportBundle(
      { destinationCategory: "downloads" },
      sources(base, {
        languageServerDiagnostics: () => ({
          running: 1,
          starts: 1,
          crashes: 0,
          refusals: [],
          logs: recorded,
        }),
      }),
    );
    const exportedText = filesOf(outcome)
      .map((file) => file.contents)
      .join("\n");
    for (const secretWord of ["canary-passphrase", "middle-secret-word", "final-cutoff-secret"]) {
      expect(exportedText).not.toContain(secretWord);
    }
  });

  it("leaves a section that cannot be read marked not available and still saves the rest", async () => {
    const base = store();
    const outcome = await exportSupportBundle(
      { destinationCategory: "other-folder" },
      sources(base, {
        readHostLog: async () => {
          throw new Error(`cannot open ${HOME}/log`);
        },
        providers: () => {
          throw new Error("registry offline");
        },
      }),
    );
    const files = filesOf(outcome);
    expect(JSON.parse(files.find((f) => f.path === "host-log.json")!.contents)).toEqual({
      available: false,
    });
    expect(JSON.parse(files.find((f) => f.path === "providers.json")!.contents)).toEqual({
      available: false,
    });
    expect(JSON.parse(files.find((f) => f.path === "versions.json")!.contents).available).toBe(
      true,
    );
    if (outcome.kind === "exported") {
      expect(outcome.receipt.sections).not.toContain("host-log");
    }
  });

  it("offers no bundle when the export cannot be recorded", async () => {
    const base = store();
    const outcome = await exportSupportBundle(
      { destinationCategory: "downloads" },
      sources(base, {
        journal: {
          append: () => {
            throw new Error("disk full");
          },
        },
      }),
    );
    expect(outcome).toEqual({
      kind: "failed",
      message: "The support bundle could not be recorded, so nothing was saved.",
    });
  });
});

describe("exportSupportBundle with a staged write", () => {
  const stage = () => {
    const calls: string[] = [];
    return {
      calls,
      stage: () => {
        calls.push("stage");
        return {
          commit: () => calls.push("commit"),
          abort: () => calls.push("abort"),
        };
      },
    };
  };

  it("puts the file in place only after the export is journaled", async () => {
    const base = store();
    const staged = stage();
    const outcome = await exportSupportBundle(
      { destinationCategory: "chosen-by-person" },
      sources(base),
      staged.stage,
    );
    expect(outcome.kind).toBe("exported");
    expect(staged.calls).toEqual(["stage", "commit"]);
  });

  it("takes the staged file back when the export cannot be recorded", async () => {
    const base = store();
    const staged = stage();
    const outcome = await exportSupportBundle(
      { destinationCategory: "chosen-by-person" },
      sources(base, {
        journal: {
          append: () => {
            throw new Error("disk full");
          },
        },
      }),
      staged.stage,
    );
    expect(outcome.kind).toBe("failed");
    expect(staged.calls).toEqual(["stage", "abort"]);
  });
});

describe("previewSupportBundle", () => {
  it("lists the sections with live counts and records nothing", async () => {
    const base = store();
    const preview = await previewSupportBundle(sources(base));
    expect(preview.sections.map((section) => section.id)).toEqual(
      SUPPORT_BUNDLE_SECTIONS.map((section) => section.id),
    );
    expect(preview.sections.find((section) => section.id === "providers")?.entries).toBe(1);
    expect(preview.sections.find((section) => section.id === "host-log")?.entries).toBe(1);
    expect(preview.sections.find((section) => section.id === "crash-records")?.entries).toBe(1);
    const recorded = base.connection
      .prepare("SELECT count(*) AS n FROM event_journal WHERE event_name = ?")
      .get("diagnostics.support-bundle-exported@1") as { n: number };
    expect(recorded.n).toBe(0);
  });
});

describe("support bundle host secret redaction", () => {
  it("redacts key prefixes, broker-issued values, and held secrets from host logs, LSP logs, and crash records", async () => {
    const base = store();
    const githubToken = `gh${"p"}_${"y".repeat(32)}`;
    const issued = `bundle-issued-${"c".repeat(12)}`;
    const held = `bundle-held-${"d".repeat(12)}`;
    noteIssuedSecret(issued);
    const release = holdSecretValue(held);
    try {
      const outcome = await exportSupportBundle(
        { destinationCategory: "chosen-by-person" },
        sources(base, {
          readHostLog: async () => [
            {
              timestamp: NOW,
              level: "error",
              event: "host.error",
              message: `Failed with ${githubToken} and ${issued} and ${held}`,
            },
          ],
          languageServerDiagnostics: () => ({
            running: 1,
            starts: 1,
            crashes: 0,
            refusals: [],
            logs: [
              {
                timestamp: NOW,
                level: "warning",
                launchClass: "static",
                message: `LSP saw ${githubToken} and ${held}`,
              },
            ],
          }),
          readCrashRecords: async () => [
            {
              recordedAt: NOW,
              process: "server",
              exitReason: `Uncaught error for ${issued}`,
              lastLines: [`stack line with ${githubToken} and ${held}`],
            },
          ],
        }),
      );
      expect(outcome.kind).toBe("exported");
      if (outcome.kind !== "exported") return;
      const serialized = outcome.files.map((file) => file.contents).join("\n");
      expect(serialized).not.toContain(githubToken);
      expect(serialized).not.toContain(issued);
      expect(serialized).not.toContain(held);
      expect(serialized).toContain("[redacted secret]");
    } finally {
      release();
    }
  });
});
