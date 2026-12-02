import { decodeProjectHookId } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { noteIssuedSecret } from "../process/secretRedaction";
import { ProjectHookService } from "./projectHookService";

const check = {
  id: decodeProjectHookId("8b534c8b-bcdd-4a1c-8a10-b256e88077f3"),
  name: "Lint",
  enabled: true,
  event: "after-turn",
  action: { kind: "command", command: "bun run lint", timeoutSeconds: 60 },
  onFailure: "ask-agent-to-fix",
} as const;
const scope = {
  threadId: "thread",
  root: "/checkout",
  mode: "code",
  current: () => true,
} as const;

describe("Project hooks", () => {
  it("runs only for changed turns and caps the fix chain at two host-started turns", async () => {
    const runs = vi.fn();
    const run = vi.fn(
      async () => ({ status: "exited", exitCode: 1, output: "A lint error" }) as const,
    );
    const next = vi.fn(async () => true);
    const service = new ProjectHookService(run, runs, () => "2026-12-02T00:00:00.000Z");
    await service.afterTurn({ ...scope, operationId: "unchanged" }, [check], false, 0, next);
    for (let round = 0; round <= 2; round++) {
      await service.afterTurn({ ...scope, operationId: String(round) }, [check], true, round, next);
    }
    expect(run).toHaveBeenCalledTimes(3);
    expect(next).toHaveBeenCalledTimes(2);
    expect(next).toHaveBeenLastCalledWith(expect.stringContaining("A lint error"), 2, true);
    expect(runs).toHaveBeenLastCalledWith(
      expect.objectContaining({
        operationId: "2",
        status: "failed",
        followUp: "limit-reached",
      }),
    );
  });

  it("continues with the saved prompt without running a shell or marking outside content", async () => {
    const command = vi.fn();
    const record = vi.fn();
    const next = vi.fn(async () => true);
    const service = new ProjectHookService(command, record, () => "2026-12-02T00:00:00.000Z");
    const action = { kind: "prompt", text: "Review the changed files." } as const;
    await service.afterTurn(
      { ...scope, operationId: "prompt" },
      [{ ...check, action, onFailure: "report" }],
      true,
      0,
      next,
    );
    expect(command).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledExactlyOnceWith(action.text, 1, false);
    expect(record).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        status: "passed",
        followUp: "started",
        output: "",
      }),
    );
  });

  it("redacts command output before retaining the first eight kilobytes", async () => {
    const secret = "octant-example-credential-held-in-memory";
    noteIssuedSecret(secret);
    const record = vi.fn();
    const service = new ProjectHookService(
      async () => ({
        status: "exited",
        exitCode: 0,
        output: `${secret} ${"界".repeat(4000)}`,
      }),
      record,
      () => "2026-12-02T00:00:00.000Z",
    );
    await service.afterTurn(
      { ...scope, operationId: "redacted", mode: "work" },
      [check],
      true,
      0,
      async () => false,
    );
    const output = record.mock.calls[0]?.[0].output;
    expect(output).not.toContain(secret);
    expect(Buffer.byteLength(output)).toBeLessThanOrEqual(8192);
    expect(Buffer.byteLength(output)).toBeGreaterThan(8189);
  });

  it("records report and block outcomes before deciding whether a commit may proceed", async () => {
    const runs = vi.fn();
    const run = vi.fn(
      async () => ({ status: "exited", exitCode: 1, output: "A test failed" }) as const,
    );
    const service = new ProjectHookService(run, runs, () => "2026-12-02T00:00:00.000Z");
    const commit = { ...check, event: "before-commit" } as const;
    expect(
      await service.beforeCommit({ ...scope, operationId: "reported" }, [
        { ...commit, onFailure: "report" },
      ]),
    ).toBeUndefined();
    expect(
      await service.beforeCommit({ ...scope, operationId: "blocked" }, [
        { ...commit, onFailure: "block-commit" },
      ]),
    ).toContain("Lint");
    expect(runs).toHaveBeenLastCalledWith(expect.objectContaining({ output: "A test failed" }));
    expect(runs).toHaveBeenCalledTimes(2);
  });
});
