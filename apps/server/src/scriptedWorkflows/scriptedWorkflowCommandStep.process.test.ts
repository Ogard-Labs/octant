import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RepositoryTestProcessPort } from "../checkout/repositoryTestProcessPort";
import { holdSecretValue } from "../process/secretRedaction";
import { createScriptedWorkflowCommandPort } from "./scriptedWorkflowCommandPort";
import type { ScriptedWorkflowCommandInput } from "./scriptedWorkflowCommandTypes";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { force: true, recursive: true });
});

function fixture(spawnRefused = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "workflow-command-")));
  folders.push(root);
  const directory = (name: string) => {
    const path = join(root, name);
    mkdirSync(path);
    return path;
  };
  const scriptDirectory = directory("scripts");
  const project = directory("project");
  mkdirSync(join(project, "nested"));
  const commandProcess = new RepositoryTestProcessPort({
    ...(spawnRefused
      ? {
          spawn: () => {
            throw new Error("Could not spawn shell");
          },
        }
      : {}),
    temporaryDirectory: directory("work"),
    receiptDirectory: directory("receipts"),
    harnessShellScriptDirectory: scriptDirectory,
    confinement: { prepare: ({ executable, args }) => ({ command: executable, args }) },
  });
  const beforeSpawn = vi.fn(() => true);
  const controller = new AbortController();
  const onStarted = vi.fn();
  const lifecycle = { signal: controller.signal, beforeSpawn, onStarted };
  const input: ScriptedWorkflowCommandInput = {
    runId: randomUUID(),
    operationId: randomUUID(),
    projectId: randomUUID(),
    level: "full-access",
    outsideContent: false,
    folder: "nested",
    command: "printf ok",
    environment: {},
    timeoutMs: 4000,
  };
  const credentialEnvironment = vi.fn(async (): Promise<Readonly<Record<string, string>>> => ({}));
  const record = vi.fn(() => "recorded" as const);
  const port = createScriptedWorkflowCommandPort({
    audit: () => ({
      forgeChanges: {
        projectForge: async () => "gitlab",
        branches: () => ({ agentsMayMerge: false, otherThreadBranches: [] }),
        record,
      },
    }),
    location: () => ({
      mode: "work",
      root: project,
      extraRoots: [],
      strict: false,
      keepSandbox: false,
      servers: [],
    }),
    egress: undefined,
    shell: () => ({
      scriptDirectory,
      process: commandProcess,
      cloudCliEnvironment: credentialEnvironment,
    }),
  });
  const execute = async (launch = input) => {
    const prepared = await port.prepare(launch);
    if (prepared.status !== "ready") throw new Error(prepared.message);
    return port.execute(launch, prepared, lifecycle);
  };
  return {
    input,
    project,
    port,
    record,
    execute,
    beforeSpawn,
    onStarted,
    controller,
    credentialEnvironment,
  };
}

describe.skipIf(process.platform === "win32")("A workflow command in its own process group", () => {
  it("refuses a GitLab merge before launch when the Project disallows agent merges", async () => {
    const { execute, input, beforeSpawn, record } = fixture(true);
    const result = await execute({ ...input, command: "glab mr merge 12" });
    expect(result).toMatchObject({ status: "unsent" });
    expect(beforeSpawn).not.toHaveBeenCalled();
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "refused", hardLine: "merge-not-asked" }),
    );
  });

  it("records a proven OS spawn refusal after admission as unsent", async () => {
    const { execute, beforeSpawn, onStarted } = fixture(true);
    expect(await execute()).toMatchObject({ status: "unsent" });
    expect(beforeSpawn).toHaveBeenCalledOnce();
    expect(onStarted).not.toHaveBeenCalled();
  });
  it("passes values as environment data and keeps a redacted, encoded tail in stream arrival order", async () => {
    const { input, execute, beforeSpawn, onStarted } = fixture();
    const release = holdSecretValue("example-sensitive-value-12345");
    try {
      const ended = await execute({
        ...input,
        environment: { TEXT: "$(echo expanded)" },
        command: `printf '%020000d' 1; printf 'example-sensitive-'; sleep .05; printf value-12345 >&2; sleep .05; printf '%s' "$TEXT"; exit 17`,
      });
      expect(beforeSpawn).toHaveBeenCalledOnce();
      expect(onStarted).toHaveBeenCalledOnce();
      expect(ended).toMatchObject({
        status: "ended",
        outsideContent: false,
        result: {
          termination: "exited",
          exitCode: 17,
          truncated: true,
          cleanupUncertain: false,
        },
      });
      if (ended.status !== "ended") throw new Error(ended.message);
      expect(ended.result.output).not.toContain("example-sensitive");
      expect(ended.result.output).not.toContain("value-12345");
      expect(ended.result.output.endsWith("$(echo expanded)")).toBe(true);
      expect(Buffer.byteLength(JSON.stringify(ended.result.output))).toBeLessThanOrEqual(16384);
    } finally {
      release();
    }
  });

  it("stops the command and its descendant on cancellation and releases its receipt", async () => {
    const { input, execute, project, controller } = fixture();
    const pidPath = join(project, "nested", "pids");
    const running = execute({ ...input, command: 'sleep 10 & echo "$$ $!" > pids; wait' });
    try {
      await vi.waitFor(() => expect(existsSync(pidPath)).toBe(true));
    } finally {
      controller.abort();
    }
    const ended = await running;
    expect(ended).toMatchObject({
      status: "ended",
      result: { termination: "cancelled", cleanupUncertain: false },
    });
    const pids = readFileSync(pidPath, "utf8").trim().split(" ").map(Number);
    expect(pids).toHaveLength(2);
    for (const pid of pids) {
      expect(() => process.kill(pid, 0)).toThrow();
    }
  });

  it("does not start after a folder changes during credential preparation", async () => {
    const { project, credentialEnvironment, execute, onStarted, beforeSpawn } = fixture();
    credentialEnvironment.mockImplementation(async () => {
      renameSync(join(project, "nested"), join(project, "other"));
      symlinkSync(join(project, "other"), join(project, "nested"));
      return {};
    });
    expect(await execute()).toMatchObject({ status: "unsent" });
    expect(beforeSpawn).not.toHaveBeenCalled();
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("reports uncertainty when persisting a started receipt fails", async () => {
    const { input, execute, onStarted } = fixture();
    onStarted.mockImplementation(() => {
      throw new Error("write refused");
    });
    expect(await execute({ ...input, command: "sleep 5" })).toMatchObject({ status: "uncertain" });
  });

  it("refuses a cancelled admission and never leaves a file in the checkout", async () => {
    const { input, project, execute, beforeSpawn, onStarted } = fixture();
    beforeSpawn.mockReturnValue(false);
    expect(await execute({ ...input, command: "touch launched" })).toMatchObject({
      status: "unsent",
    });
    expect(onStarted).not.toHaveBeenCalled();
    expect(existsSync(join(project, "nested", "launched"))).toBe(false);
  });
});
