import { PassThrough } from "node:stream";
import { GlobalSequence } from "@octant/contracts";
import { MAX_SCRIPTED_WORKFLOW_REPLY_BYTES } from "@octant/contracts/scripted-workflows";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { holdSecretValue } from "../process/secretRedaction";
import { redactScriptedWorkflowSource } from "./scriptedWorkflowRedaction";
import { ScriptedTestHarness } from "./scriptedTestScript.test-support";
import { ScriptedWorkflowActivations } from "./scriptedWorkflowActivations";
import { RealWorkflowHost } from "./scriptedWorkflowRealHost.test-support";
import { encodeScriptedWorkflowFrames } from "./scriptedWorkflowIpcFrames";
import { ScriptedWorkflowWorkerChannel } from "./scriptedWorkflowWorkerLauncher";

const harnesses: ScriptedTestHarness[] = [];
const hosts: RealWorkflowHost[] = [];
afterEach(async () => {
  for (const h of harnesses.splice(0)) h.close();
  for (const host of hosts.splice(0)) await host.close();
});

function newHarness(): ScriptedTestHarness {
  const h = new ScriptedTestHarness();
  harnesses.push(h);
  return h;
}

const PERSON = { kind: "local-user" } as const;
const SECRET = `ghp_${"AbCdEfGhIjKlMnOpQrStUvWxYz0123456789"}`;
const OTHER_SECRET = `ghp_${"9876543210zYxWvUtSrQpOnMlKjIhGfEdCbA"}`;
/** Enough of a secret to matter if a cut left it behind. */
const LEAKS = [SECRET, SECRET.slice(0, 12), OTHER_SECRET, OTHER_SECRET.slice(0, 12)];

/**
 * Text that a cut at `maxBytes` (quotes included) would end part-way through
 * the secret, leaving its first 16 characters.
 */
function straddling(maxBytes: number): string {
  return `${"x".repeat(maxBytes - 2 - 17)} ${SECRET} after`;
}

const MESSAGE = 2 * 1024;

function expectNoSecret(texts: ReadonlyArray<string>): void {
  for (const text of texts) {
    for (const leak of LEAKS) expect(text).not.toContain(leak);
  }
}

/** Every payload the journal holds, as stored, whichever aggregate it belongs to. */
function rows(h: ScriptedTestHarness): string[] {
  const found = h.host.connection.prepare("SELECT payload_json FROM event_journal").all();
  return found.map((row) => String((row as { readonly payload_json: unknown }).payload_json));
}

/** The lines the host keeps for display after its worker logged `lines`. */
async function displayedLog(
  h: ScriptedTestHarness,
  runId: string,
  lines: ReadonlyArray<string>,
): Promise<ReadonlyArray<string>> {
  // A worker process made of two streams: the real channel decodes what it "writes".
  const stdout = new PassThrough();
  let exit: () => void = () => undefined;
  const wait = new Promise<{ readonly code: number; readonly signal: null }>((resolve) => {
    exit = () => resolve({ code: 0, signal: null });
  });
  const channel = new ScriptedWorkflowWorkerChannel(
    {
      pid: 1,
      ready: Promise.resolve(),
      once: () => undefined,
      stdin: new PassThrough(),
      stdout,
      wait,
      stop: async () => {
        stdout.end();
        exit();
      },
    },
    async () => undefined,
  );
  const activations = new ScriptedWorkflowActivations({
    launcher: { launch: async () => ({ status: "started", worker: channel }) },
    store: h.store,
    scriptSeconds: () => 10,
    timers: { set: () => () => undefined },
  });
  activations.attach(h.driver);
  activations.start(runId, "log-activation");
  const messages = [{ type: "ready" }, ...lines.map((line) => ({ type: "log", line }))];
  for (const message of messages) {
    const framed = encodeScriptedWorkflowFrames(message);
    if (framed.status !== "framed") throw new Error("the worker message is too large");
    for (const line of framed.lines) stdout.write(line);
  }
  await vi.waitFor(() => expect(activations.log(runId)).toHaveLength(lines.length));
  const kept = activations.log(runId);
  await activations.stopAll();
  return kept;
}

describe("scripted workflow redaction", () => {
  it("lets a seeded secret appear in no decoded event, key, diagnostic, label, reply or displayed log line, including the receiver's journal and failed commands", async () => {
    const h = newHarness();

    const runId = await h.start(h.enable("values"), "start-values", { note: `use ${SECRET}` });
    const script = h.script(runId);
    h.driver.label(runId, script.activationId, {
      title: `Triage ${SECRET}`,
      tags: [`t ${SECRET}`],
    });
    const stepAnswer = script.step("read", { found: SECRET, list: [`one ${SECRET}`] });
    h.receiver.plan({ endsWith: { kind: "completed" }, reply: `Done with ${SECRET}` });
    script.agent("triage", { brief: `Use ${SECRET}.`, title: `Title ${SECRET}` });
    await h.settle(runId);
    const kept = await displayedLog(h, runId, [`token ${SECRET}`, `plain ${SECRET}`]);

    const finishing = await h.start(h.enable("finishes"), "start-finishes");
    h.script(finishing).finish({ result: SECRET });
    await h.settle(finishing);

    const stopping = await h.start(h.enable("stops"), "start-stops");
    h.driver.finished(stopping, h.script(stopping).activationId, {
      outcome: "stopped",
      reason: straddling(MESSAGE),
    });
    await h.settle(stopping);

    const erroring = await h.start(h.enable("errors"), "start-errors");
    h.driver.scriptError(erroring, h.script(erroring).activationId, {
      kind: "script-error",
      message: straddling(MESSAGE),
    });
    await h.settle(erroring);

    const failing = await h.start(h.enable("fails"), "start-fails");
    h.script(failing).call({ kind: "step", name: "write", args: null }, () => {
      throw new Error(straddling(MESSAGE));
    });
    await h.settle(failing);

    const refused = await h.start(h.enable("refused"), "start-refused");
    h.receiver.plan({ refuse: { answer: "other-refusal", message: straddling(MESSAGE) } });
    h.script(refused).agent("ask", { brief: "Ask." });
    await h.settle(refused);
    h.driver.command({
      kind: "cancel",
      runId: refused,
      commandId: "cancel-1",
      principal: PERSON,
      reason: straddling(MESSAGE),
    });
    await h.settle(refused);

    const long = await h.start(h.enable("long"), "start-long");
    h.receiver.plan({
      endsWith: { kind: "completed" },
      reply: straddling(MAX_SCRIPTED_WORKFLOW_REPLY_BYTES),
    });
    h.script(long).agent("write", { brief: "Write." });
    await h.settle(long);

    const rejected = [
      h.driver.command({ kind: "cancel", runId, commandId: SECRET, principal: PERSON }),
      h.driver.startRun({
        definitionId: h.enable("never"),
        input: {},
        origin: "person",
        commandId: `start ${SECRET}`,
        principal: PERSON,
      }),
    ];

    const journal = rows(h);
    expectNoSecret(journal);
    expectNoSecret(kept);
    expectNoSecret([JSON.stringify(rejected), JSON.stringify(h.run(runId))]);
    // The worker is answered from the journal, so it receives the redacted value too.
    expect(stepAnswer).toMatchObject({
      type: "result",
      result: { found: "[redacted secret]", list: ["one [redacted secret]"] },
    });
    expect(kept).toHaveLength(2);
    expect(rejected.map((outcome) => outcome.status)).toEqual(["refused", "refused"]);
    expect(h.run(runId).label.title).toBe("Triage [redacted secret]");
    expect(journal.filter((row) => row.includes("[redacted")).length).toBeGreaterThan(8);
    // Ids and digests are not secret-shaped, so they are journaled as they were.
    expect(journal.some((row) => row.includes(runId))).toBe(true);
    expect(h.run(runId).steps[0]?.argsDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("cuts a displayed log line only after the host's own secrets are redacted", async () => {
    const h = newHarness();
    const runId = await h.start(h.enable("logs"), "start-logs");
    // A value only the host knows has no shape the worker could recognise.
    const issued = `workflow-held-${"q7".repeat(12)}`;
    const release = holdSecretValue(issued);
    try {
      // The kept line is 1 KiB, quotes included; this one runs across that cut.
      const kept = await displayedLog(h, runId, [`${"x".repeat(1024 - 2 - 17)} ${issued} after`]);
      expect(kept).toHaveLength(1);
      expect(kept[0]).not.toContain(issued.slice(0, 12));
      expect(Buffer.byteLength(JSON.stringify(kept[0]))).toBeLessThanOrEqual(1024);
    } finally {
      release();
    }
  });

  it("keeps a secret in an agent step's brief out of the folder turn's journal", async () => {
    const host = await RealWorkflowHost.create();
    hosts.push(host);
    await host.start();
    const runId = await host.startRun(host.enable());

    host.script(runId).agent("triage", { brief: `MARK use ${SECRET}.` });
    await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), {
      timeout: 20_000,
      interval: 50,
    });

    const events = host.engine.host.journal.replay({
      afterSequence: Schema.decodeUnknownSync(GlobalSequence)(0),
      limit: 1_000,
    });
    expect(events.length).toBeLessThan(1_000);
    expectNoSecret(events.map((event) => JSON.stringify(event)));
    expectNoSecret(host.provider.requests.flatMap((request) => [...request.userMessages]));
    expect(host.provider.requestsMarked("MARK use [redacted secret].")).not.toHaveLength(0);
  }, 60_000);

  it("refuses a key that redaction would change, wherever the key came from", async () => {
    const h = newHarness();
    const definitionId = h.enable("keys");
    expect(
      h.driver.startRun({
        definitionId,
        input: { [SECRET]: 1 },
        origin: "person",
        commandId: "start-input",
        principal: PERSON,
      }),
    ).toEqual({ status: "refused", reason: "secret-in-key" });

    const inStep = await h.start(definitionId, "start-step");
    h.script(inStep).step("read", { nested: [{ [SECRET]: true }] });
    await h.settle(inStep);

    const inArgs = await h.start(h.enable("args"), "start-args");
    h.script(inArgs).agent("triage", { brief: "Triage.", [SECRET]: true });
    await h.settle(inArgs);

    const inResult = await h.start(h.enable("result"), "start-result");
    h.script(inResult).finish({ [SECRET]: 1 });
    await h.settle(inResult);

    for (const runId of [inStep, inArgs, inResult]) {
      expect(h.run(runId).cancel?.payload.failure?.kind).toBe("secret-in-key");
    }
    expectNoSecret(rows(h));
  });

  it("refuses two keys that redact to one", async () => {
    const h = newHarness();
    const runId = await h.start(h.enable(), "start-1");

    h.script(runId).step("read", { [SECRET]: 1, [OTHER_SECRET]: 2 });
    await h.settle(runId);

    expect(h.run(runId).cancel?.payload.failure?.kind).toBe("secret-in-key");
    expect(h.names(runId)).not.toContain("step-settled-done");
    expectNoSecret(rows(h));
  });

  it("refuses a control value that redaction would change, and journals none of it", async () => {
    const h = newHarness();
    const cases: ReadonlyArray<(script: ReturnType<ScriptedTestHarness["script"]>) => void> = [
      (script) => void script.step(`read.${SECRET}`, 1),
      (script) => void script.agent("triage", { brief: "Triage.", model: SECRET }),
      (script) =>
        void script.agent("triage", {
          brief: "Triage.",
          output: { type: "object", description: straddling(MESSAGE) },
        }),
      (script) =>
        void script.agent("triage", {
          brief: "Triage.",
          output: { type: "object", properties: { [SECRET]: { type: "string" } } },
        }),
      (script) =>
        void h.driver.label(script.runId, script.activationId, {
          subject: `https://example.test/?token=${SECRET}`,
        }),
    ];
    for (const [index, act] of cases.entries()) {
      const runId = await h.start(h.enable(`control-${index}`), `start-${index}`);
      act(h.script(runId));
      await h.settle(runId);
      expect(h.run(runId).cancel?.payload.failure, `case ${index}`).toMatchObject({
        kind: "secret-in-control-value",
      });
      expect(h.run(runId).steps).toHaveLength(0);
    }

    const runId = await h.start(h.enable("commands"), "start-commands");
    const definitionId = h.enable("unstarted");
    const before = rows(h).length;
    expect(
      h.driver.command({ kind: "cancel", runId, commandId: SECRET, principal: PERSON }),
    ).toEqual({ status: "refused", reason: "secret-in-control-value" });
    for (const id of [
      { origin: "person" as const, commandId: SECRET },
      { origin: "agent" as const, key: SECRET },
    ]) {
      expect(h.driver.startRun({ definitionId, input: {}, ...id })).toEqual({
        status: "refused",
        reason: "secret-in-control-value",
      });
    }
    expect(() => h.enable("leaky", "auto", { source: `export const key = "${SECRET}";` })).toThrow(
      "holds a secret",
    );
    expect(rows(h)).toHaveLength(before);
    expectNoSecret(rows(h));
  });
});

describe("the secret rule for a workflow's source", () => {
  it("refuses to enable a source with a secret in a comment", () => {
    const h = newHarness();
    const before = rows(h).length;
    expect(() =>
      h.enable("commented", "auto", { source: "// token: abc123\nexport default null" }),
    ).toThrow("holds a secret");
    expect(rows(h)).toHaveLength(before);
  });

  it("enables a source that only names a credential in code", async () => {
    const h = newHarness();
    const source = "type Input = { token: string };\nexport default null";
    const definitionId = h.enable("typed", "auto", { source });
    const runId = await h.start(definitionId, "start-typed");
    expect(runId).toBeTruthy();
    expect(rows(h).some((row) => row.includes("token: string"))).toBe(true);
  });

  it("refuses a source that holds a value the host knows", () => {
    const h = newHarness();
    const release = holdSecretValue("host-only-value-123456");
    try {
      expect(() =>
        h.enable("known", "auto", { source: 'const x = "host-only-value-123456";' }),
      ).toThrow("holds a secret");
    } finally {
      release();
    }
  });

  it("redacts a secret in a block comment without taking the comment's end", () => {
    const redacted = redactScriptedWorkflowSource(
      "/* authorization: Basic xyz */\nexport default 1;",
    );
    expect(redacted).toEqual({ source: "/* [redacted]*/\nexport default 1;", changed: true });
  });

  it("keeps the full rule for a run event carrying a credential assignment", async () => {
    const h = newHarness();
    const runId = await h.start(h.enable("assign"), "start-assign");
    h.script(runId).step("read", { found: "token = 'abc'" });
    await h.settle(runId);
    expect(rows(h).join("\n")).not.toContain("token = 'abc'");
  });
});
