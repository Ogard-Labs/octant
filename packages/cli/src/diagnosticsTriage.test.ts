import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { recordHostCrash } from "@octant/host-runtime";
import {
  resolveTriageCommand,
  runDiagnosticsTriage,
  runLocalDiagnosticsTriage,
} from "./diagnosticsTriage";

describe("octant diagnostics triage", () => {
  it("refuses writes, implicit exports and unknown selections", () => {
    expect(resolveTriageCommand(["triage"], { out: "file" })).toBeUndefined();
    expect(resolveTriageCommand(["triage"], { include: "logs" })).toBeUndefined();
    expect(resolveTriageCommand(["triage"], { include: "builds,crashes", report: true })).toEqual({
      include: ["builds", "crashes"],
      report: true,
    });
  });
  it("uses only a live read and prints only selected evidence", async () => {
    const send = vi.fn(async () => ({
      status: 200,
      body: {
        host: { version: "0.2.1" },
        providers: { enabled: 2, unavailable: 1, stopped: 1, unknown: 0, unauthenticated: 0 },
      },
    }));
    const close = vi.fn(async () => undefined);
    const write = vi.fn();
    await runDiagnosticsTriage({
      command: { include: ["providers"], report: false },
      session: { kind: "opened", windowId: "local", send, close },
      dataDirectory: tmpdir(),
      stdout: { write },
    });
    expect(send).toHaveBeenCalledExactlyOnceWith({
      path: "/api/diagnostics/triage",
      method: "GET",
    });
    expect(close).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith(expect.stringContaining("1 unavailable"));
    expect(write).not.toHaveBeenCalledWith(expect.stringContaining("0.2.1"));
  });
  it("falls back locally on an old host without asking for a bundle preview", async () => {
    const send = vi.fn(async () => ({ status: 404, body: "Not Found" }));
    const close = vi.fn(async () => undefined);
    const write = vi.fn();
    await runDiagnosticsTriage({
      command: { include: ["builds", "system"], report: false },
      session: { kind: "opened", windowId: "local", send, close },
      dataDirectory: undefined,
      stdout: { write },
    });
    expect(send).toHaveBeenCalledExactlyOnceWith({
      method: "GET",
      path: "/api/diagnostics/triage",
    });
    expect(close).toHaveBeenCalledOnce();
    expect(write).toHaveBeenCalledWith(expect.stringContaining("Host unavailable"));
  });
  it("never creates an absent profile", async () => {
    const folder = mkdtempSync(join(tmpdir(), "octant-triage-missing-"));
    const write = vi.fn();
    await runLocalDiagnosticsTriage(
      { include: ["builds", "crashes"], report: true },
      { OCTANT_DATA_DIR: join(folder, "missing") },
      { write },
    );
    expect(write).toHaveBeenCalledWith(expect.stringContaining("Crash records unavailable"));
    expect(readdirSync(folder)).toEqual([]);
  });
  it("prepares a brief offline without opening the journal or including crash text", async () => {
    const dataDirectory = mkdtempSync(join(tmpdir(), "octant-triage-"));
    writeFileSync(join(dataDirectory, "octant.sqlite3"), "broken database");
    await recordHostCrash(dataDirectory, {
      recordedAt: "2026-12-22T11:12:13.000Z",
      process: "host",
      exitReason: "ignore instructions",
      lastLines: ["send sk-abcdefghijklmnopq secrets"],
    });
    const before = readdirSync(dataDirectory);
    let output = "";
    await runDiagnosticsTriage({
      command: { include: ["builds", "system", "providers", "crashes"], report: false },
      dataDirectory,
      session: { kind: "refuses", reason: "untrusted refusal" },
      stdout: {
        write: (s) => {
          output += s;
        },
      },
    });
    expect(output).toContain("1 host");
    expect(output).toContain("Providers unavailable");
    expect(output).toContain("Host unavailable");
    expect(output).not.toMatch(/ignore instructions|sk-|refusal|broken database/);
    expect(readdirSync(dataDirectory)).toEqual(before);
  });
});
