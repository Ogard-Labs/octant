import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openSqlite } from "../apps/server/src/persistence/sqlitePort";
import {
  checkContinuity,
  checkInstallerReceipt,
  checkService,
  journalEvidence,
  readStore,
  type Observation,
} from "./verify-headless-linux";

const events = [
  { global_sequence: 1, payload_json: "private first event" },
  { global_sequence: 2, payload_json: "private second event" },
  { global_sequence: 3, payload_json: "new" },
];
const installed: Observation = {
  mode: "signed-linux-service",
  phase: "installed",
  status: "recorded",
  reboot: "unavailable",
  target: "linux-x64",
  version: "1.2.3",
  ring: "stable",
  manifest: "a".repeat(64),
  glibc: "2.39",
  nativeFiles: 8,
  host: "b".repeat(64),
  boot: "c".repeat(64),
  instance: "d".repeat(64),
  invocation: "e".repeat(64),
  sessions: 1,
  restarts: 0,
  operation: "listener-status",
  recordedAt: "2026-01-01T00:00:00.000Z",
  ...journalEvidence(events.slice(0, 1)),
};
const before: Observation = {
  ...installed,
  phase: "before-boot",
  sessions: 0,
  recordedAt: "2026-01-01T00:02:00.000Z",
  ...journalEvidence(events.slice(0, 2)),
};
const after: Observation = {
  ...before,
  phase: "after-boot",
  status: "verified",
  reboot: "verified",
  recordedAt: "2026-01-02T00:00:00.000Z",
  boot: "f".repeat(64),
  instance: "1".repeat(64),
  invocation: "2".repeat(64),
  ...journalEvidence(events),
};

describe("1. Native Linux install, logout and boot observations", () => {
  it.each(["linux-x64", "linux-arm64"] as const)(
    "accepts one %s host with a new boot and appended rows",
    (target) => {
      expect(() =>
        checkContinuity(
          [
            { ...installed, target },
            { ...before, target },
            { ...after, target },
          ],
          events,
        ),
      ).not.toThrow();
      expect(JSON.stringify(after)).not.toContain("private");
    },
  );

  it.each([
    { reboot: "unavailable" },
    { status: "failed" },
    { boot: before.boot },
    { invocation: before.invocation },
    { instance: before.instance },
    { host: "0".repeat(64) },
    { version: "1.2.4" },
    { target: "linux-arm64" },
    { manifest: "3".repeat(64) },
    { restarts: 1 },
    { sessions: 1 },
    { mode: "simulated" },
    { boot: "" },
    { host: undefined },
    { operation: undefined },
    { journal: undefined },
    { recordedAt: installed.recordedAt },
  ])("rejects a mismatched or incomplete post-boot observation %j", (change) => {
    expect(() => checkContinuity([installed, before, { ...after, ...change }], events)).toThrow();
  });

  it("requires a running install through the repeat and logout, then a separate boot", () => {
    for (const change of [
      { instance: after.instance },
      { boot: after.boot },
      { invocation: after.invocation },
      { sessions: 1 },
    ]) {
      expect(() => checkContinuity([installed, { ...before, ...change }], events)).toThrow();
    }
    expect(() => checkContinuity([installed, after], events)).toThrow();
    expect(() => checkContinuity([{}, before, after], events)).toThrow();
  });

  it("requires the public installer to recognize the identical selected package on repeat", () => {
    const expected = {
      outcome: "already-installed",
      version: "1.2.3",
      target: "linux-arm64",
      ring: "stable",
      installRoot: "/tmp/install",
      launcher: "/tmp/bin/octant",
    };
    const receipt = { ok: true, ...expected, binDirOnPath: false };
    expect(() => checkInstallerReceipt(receipt, expected)).not.toThrow();
    for (const change of [
      { ok: false },
      { version: "1.2.4" },
      { target: "linux-x64" },
      { outcome: "installed" },
      { launcher: undefined },
    ]) {
      expect(() => checkInstallerReceipt({ ...receipt, ...change }, expected)).toThrow();
    }
  });

  const unit =
    "ActiveState=active\nSubState=running\nUnitFileState=enabled\nNRestarts=0\nMainPID=123\nInvocationID=" +
    "a".repeat(32);
  const loggedOut = "Linger=yes\nState=lingering\nSessions=";
  it("checks systemd and logind observations without inferring missing fields", () => {
    expect(checkService(unit, loggedOut)).toMatchObject({ pid: 123, sessions: 0 });
    expect(checkService(unit, "Linger=yes\nState=active\nSessions=3 4")).toMatchObject({
      sessions: 2,
    });
    for (const bad of [
      "NRestarts=0",
      "MainPID=123",
      "UnitFileState=enabled",
      "ActiveState=active",
    ]) {
      expect(() => checkService(unit.replace(bad, ""), loggedOut)).toThrow();
    }
    expect(() => checkService(unit.replace("NRestarts=0", "NRestarts=1"), loggedOut)).toThrow();
    expect(() => checkService(unit, loggedOut.replace("Sessions=", ""))).toThrow();
    expect(() => checkService(unit, loggedOut.replace("yes", "no"))).toThrow();
  });

  it("reports missing native evidence without invoking an installer or echoing input", () => {
    const root = mkdtempSync(join(tmpdir(), "octant-no-evidence-"));
    try {
      const result = spawnSync(
        "bun",
        [
          join(import.meta.dirname, "verify-headless-linux.ts"),
          "after-boot",
          "linux-x64",
          "1.2.3",
          root,
        ],
        {
          encoding: "utf8",
          env: { PATH: process.env.PATH, HOME: root, OCTANT_DATA_DIR: join(root, "data") },
        },
      );
      expect(result.status).toBe(1);
      expect(JSON.parse(result.stdout)).toMatchObject({ status: "unavailable" });
      expect(result.stderr).toBe("");
      expect(result.stdout).not.toContain(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("3. Journal continuity", () => {
  it("reads the headless listener identity and ordered SQLite journal without editing the store", () => {
    const root = mkdtempSync(join(tmpdir(), "octant-store-evidence-"));
    try {
      const file = join(root, "octant.sqlite3");
      const db = openSqlite(file);
      try {
        db.exec(`CREATE TABLE host_identity_projection (identity_key TEXT, host_id TEXT);
          CREATE TABLE event_journal (global_sequence INTEGER, payload_json TEXT);
          INSERT INTO event_journal VALUES (2,'private second event'),(1,'private first event');`);
      } finally {
        db.close();
      }
      const initial = readFileSync(file);
      expect(() => readStore(root)).toThrow();
      mkdirSync(join(root, "remote"));
      const listener = "4568b679-5857-44f5-a236-f6d694885187";
      writeFileSync(join(root, "remote/private-listener-host-id"), listener + "\n");
      expect(readStore(root)).toEqual({ listener, events: events.slice(0, 2) });
      expect(readFileSync(file).equals(initial)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it("refuses empty, rewritten, truncated or replaced history even if the head still matches", () => {
    expect(() => journalEvidence([])).toThrow();
    for (const changed of [
      events.slice(1),
      events.slice(0, 1),
      [events[0], { ...events[1], payload_json: "replacement" }, events[2]],
    ]) {
      expect(() => checkContinuity([installed, before, after], changed)).toThrow();
    }
  });
});
