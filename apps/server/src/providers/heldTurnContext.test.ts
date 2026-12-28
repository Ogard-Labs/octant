import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeProviderInstanceId,
  decodeProviderSessionId,
  type CorrelationId,
  type ProviderContextBlock,
  type ProviderRuntimeEvent,
  type UtcTimestamp,
} from "@octant/contracts";
import { PROVIDER_CONTEXT_RESTATED } from "@octant/provider-sdk/thread-conformance";
import { afterEach, describe, expect, it } from "vitest";
import { HeldTurnContext, HeldTurnContextFile } from "./heldTurnContext";

const sessionId = decodeProviderSessionId("90000000-0000-4000-8000-000000000001");
const fields = {
  instanceId: decodeProviderInstanceId("90000000-0000-4000-8000-000000000002"),
  sessionId,
  sequence: 1,
  correlationId: "90000000-0000-4000-8000-000000000003" as CorrelationId,
  occurredAt: "2026-10-25T10:00:00.000Z" as UtcTimestamp,
};
const completed: ProviderRuntimeEvent = { ...fields, kind: "completed" };
const keptUsage: ProviderRuntimeEvent = {
  ...fields,
  kind: "usage",
  inputTokens: 100,
  outputTokens: 10,
  promptRetention: "kept",
};
const instructions = { kind: "instructions", text: "Stay concise." } as const;
const mention = { kind: "user-message", text: "Mentioned thread." } as const;

function completeTurn(
  ledger: HeldTurnContext,
  resumed: boolean,
  context: ReadonlyArray<ProviderContextBlock>,
) {
  const delta = ledger.forTurn({ sessionId, resumed, context });
  ledger.observe(keptUsage);
  ledger.observe(completed);
  return delta;
}

describe("HeldTurnContext", () => {
  it("sends standing context once, then only the new turn on the resumed session", () => {
    const ledger = new HeldTurnContext();
    expect(completeTurn(ledger, false, [instructions]).context).toEqual([instructions]);
    expect(completeTurn(ledger, true, [instructions, mention]).context).toEqual([mention]);
    expect(completeTurn(ledger, true, [instructions]).context).toEqual([]);
  });

  it("resends standing context after a turn that did not complete", () => {
    const ledger = new HeldTurnContext();
    ledger.forTurn({ sessionId, resumed: false, context: [instructions] });
    ledger.observe({
      ...fields,
      kind: "failed",
      failure: { category: "provider-failed", message: "The runtime stopped." },
    });
    expect(ledger.forTurn({ sessionId, resumed: true, context: [instructions] }).context).toEqual([
      instructions,
    ]);
  });

  it("keeps sending standing context to a runtime that never says it keeps its prompts", () => {
    const ledger = new HeldTurnContext();
    ledger.forTurn({ sessionId, resumed: false, context: [instructions] });
    ledger.observe(completed);
    expect(ledger.forTurn({ sessionId, resumed: true, context: [instructions] }).context).toEqual([
      instructions,
    ]);
  });

  it("holds nothing for a session started afresh under the same id", () => {
    const ledger = new HeldTurnContext();
    completeTurn(ledger, false, [instructions]);
    expect(completeTurn(ledger, false, [instructions]).context).toEqual([instructions]);
  });

  it("resends standing context once the runtime compacts the session", () => {
    const ledger = new HeldTurnContext();
    completeTurn(ledger, false, [instructions]);
    ledger.forTurn({ sessionId, resumed: true, context: [instructions] });
    ledger.observe({ ...fields, kind: "context-compacted", trigger: "automatic" });
    ledger.observe(completed);
    expect(completeTurn(ledger, true, [instructions]).context).toEqual([instructions]);
  });

  it("resends standing context after a requested compaction", () => {
    const ledger = new HeldTurnContext();
    completeTurn(ledger, false, [instructions]);
    ledger.forget(sessionId);
    expect(completeTurn(ledger, true, [instructions]).context).toEqual([instructions]);
  });

  it("restates the standing context when a held block is withdrawn", () => {
    const ledger = new HeldTurnContext();
    const skill = { kind: "instructions", text: "Review as a skeptic." } as const;
    ledger.forTurn({ sessionId, resumed: false, context: [instructions, skill] });
    ledger.observe(keptUsage);
    ledger.observe(completed);
    expect(ledger.forTurn({ sessionId, resumed: true, context: [instructions] }).context).toEqual([
      { kind: "instructions", text: PROVIDER_CONTEXT_RESTATED },
      instructions,
    ]);
    ledger.observe(keptUsage);
    ledger.observe(completed);
    expect(completeTurn(ledger, true, [instructions]).context).toEqual([]);
  });

  it("restates everything after a restating turn fails, since the runtime may have kept its restatement", () => {
    const ledger = new HeldTurnContext();
    const skill = { kind: "instructions", text: "Review as a skeptic." } as const;
    completeTurn(ledger, false, [instructions, skill]);
    ledger.forTurn({ sessionId, resumed: true, context: [instructions] });
    ledger.observe(keptUsage);
    ledger.observe({
      ...fields,
      kind: "failed",
      failure: { category: "provider-failed", message: "The runtime stopped." },
    });
    expect(
      ledger.forTurn({ sessionId, resumed: true, context: [instructions, skill] }).context,
    ).toEqual([instructions, skill]);
  });

  it("resends a restored status file after a turn that sent a newer version was interrupted", () => {
    const ledger = new HeldTurnContext();
    const statusA = { kind: "work-item", key: "STATUS.md", text: "Status A." } as const;
    const statusB = { kind: "work-item", key: "STATUS.md", text: "Status B." } as const;
    completeTurn(ledger, false, [instructions, statusA]);
    expect(
      ledger.forTurn({ sessionId, resumed: true, context: [instructions, statusB] }).context,
    ).toEqual([statusB]);
    ledger.observe(keptUsage);
    ledger.observe({ ...fields, kind: "interrupted", message: "Stopped by the person." });
    expect(completeTurn(ledger, true, [instructions, statusA]).context).toEqual([statusA]);
    expect(completeTurn(ledger, true, [instructions, statusA]).context).toEqual([]);
  });
});

describe("HeldTurnContext kept on disk", () => {
  const directories: string[] = [];
  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });
  const storePath = () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-held-context-"));
    directories.push(directory);
    return join(directory, "providers", "held-turn-context.json");
  };
  const restarted = (path: string) => {
    const ledger = new HeldTurnContext();
    ledger.persistTo(new HeldTurnContextFile(path));
    return ledger;
  };

  it("sends a resumed session only what is new on its first turn after a restart", () => {
    const path = storePath();
    completeTurn(restarted(path), false, [instructions]);

    expect(completeTurn(restarted(path), true, [instructions, mention]).context).toEqual([mention]);
    const file = readFileSync(path, "utf8");
    expect(file).not.toContain(instructions.text);
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it("sends only the newer status file after a restart, keeping its key and never its text on disk", () => {
    const path = storePath();
    const status = { kind: "project-memory", key: "work-status", text: "Draft sent." } as const;
    const revised = { ...status, text: "Draft signed." } as const;
    completeTurn(restarted(path), false, [instructions, status]);

    const after = restarted(path);
    expect(completeTurn(after, true, [instructions, revised, mention])).toEqual({
      kind: "appended",
      context: [revised, mention],
      held: [instructions],
    });
    expect(completeTurn(after, true, [instructions, revised]).context).toEqual([]);
    const file = readFileSync(path, "utf8");
    expect(file).not.toContain(status.text);
    expect(file).not.toContain(status.key);
  });

  it("sends standing context again after a restart that followed a compaction", () => {
    const path = storePath();
    const before = restarted(path);
    completeTurn(before, false, [instructions]);
    before.forTurn({ sessionId, resumed: true, context: [instructions] });
    before.observe({ ...fields, kind: "context-compacted", trigger: "automatic" });

    expect(completeTurn(restarted(path), true, [instructions]).context).toEqual([instructions]);
  });

  it("sends standing context again after a restart when the session was started afresh", () => {
    const path = storePath();
    completeTurn(restarted(path), false, [instructions]);
    restarted(path).forTurn({ sessionId, resumed: false, context: [] });

    expect(completeTurn(restarted(path), true, [instructions]).context).toEqual([instructions]);
  });

  it("keeps nothing on disk for a runtime that never says it keeps its prompts", () => {
    const path = storePath();
    const before = restarted(path);
    before.forTurn({ sessionId, resumed: false, context: [instructions] });
    before.observe(completed);

    expect(completeTurn(restarted(path), true, [instructions]).context).toEqual([instructions]);
  });

  it("sends standing context again after a restart when dropping a holding could not be written", () => {
    const path = storePath();
    const before = restarted(path);
    completeTurn(before, false, [instructions]);
    mkdirSync(`${path}.tmp`);
    before.forTurn({ sessionId, resumed: false, context: [] });

    expect(completeTurn(restarted(path), true, [instructions]).context).toEqual([instructions]);
  });

  it("sends everything after a restart that followed a failed restatement", () => {
    const path = storePath();
    const before = restarted(path);
    const skill = { kind: "instructions", text: "Review as a skeptic." } as const;
    completeTurn(before, false, [instructions, skill]);
    before.forTurn({ sessionId, resumed: true, context: [instructions] });
    before.observe(keptUsage);
    before.observe({ ...fields, kind: "interrupted", message: "The turn was stopped." });

    expect(completeTurn(restarted(path), true, [instructions, skill]).context).toEqual([
      instructions,
      skill,
    ]);
  });

  it("holds nothing when the record on disk is unreadable", () => {
    const path = storePath();
    completeTurn(restarted(path), false, [instructions]);
    writeFileSync(path, JSON.stringify({ version: 1, sessions: [{ sessionId, held: ["x"] }] }));

    expect(completeTurn(restarted(path), true, [instructions]).context).toEqual([instructions]);
  });
});
