import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ScriptedWorkflowRunEvent } from "@octant/contracts/scripted-workflows";
import {
  crashAtCheckoutRecord,
  damagedReceiptOf,
  loggedOrigin,
  removeWorktreeByHand,
  unlockWorktree,
} from "./scriptedWorkflowCodeCreation.test-support";
import { scriptedWorkflowNewThreadId } from "./scriptedWorkflowEventStore";
import { git, RealWorkflowHost } from "./scriptedWorkflowRealHost.test-support";

/*
 * A workflow's Code step creating its thread on the real host: the fence
 * before the creation, a creation the host died in, and the folder such a
 * creation leaves behind. Code's runtime, its receipts and Git are real; the
 * crash and the person's own Git commands are the test's.
 */

type EventName = ScriptedWorkflowRunEvent["name"];

const PERSON = { kind: "local-user" } as const;
const WAIT = { timeout: 30_000, interval: 25 } as const;
const BRIEF = "[fx:code-creation] Label the report.";

const hosts: RealWorkflowHost[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const host of hosts.splice(0)) await host.close();
});

async function codeHost(setUp?: (host: RealWorkflowHost) => void): Promise<RealWorkflowHost> {
  const host = await RealWorkflowHost.create();
  hosts.push(host);
  host.codeProject = true;
  setUp?.(host);
  await host.start();
  return host;
}

function eventsNamed<N extends EventName>(
  host: RealWorkflowHost,
  runId: string,
  name: N,
): Array<Extract<ScriptedWorkflowRunEvent, { name: N }>> {
  return host.engine.store.projection
    .runEvents(runId)
    .filter(
      (event): event is Extract<ScriptedWorkflowRunEvent, { name: N }> => event.name === name,
    );
}

function runOf(host: RealWorkflowHost, runId: string) {
  const run = host.engine.store.readRun(runId);
  if (run === undefined) throw new Error(`no run ${runId}`);
  return run;
}

async function waitForEvent(host: RealWorkflowHost, runId: string, name: EventName) {
  await vi.waitFor(() => expect(host.names(runId)).toContain(name), WAIT);
}

/** The next boot, once host start's workflow recovery has run. */
async function reboot(host: RealWorkflowHost): Promise<void> {
  await host.restart();
  await host.boot.recovered;
  await host.engine.driver.idle();
}

/** Each call Code's creation got on this boot, with the worktrees Git listed as it began. */
function creationsOf(host: RealWorkflowHost): Array<ReadonlyArray<string>> {
  const creations: Array<ReadonlyArray<string>> = [];
  host.wrapCode = (code) => ({
    ...code,
    createThread: async (creation, options) => {
      creations.push(await host.codeWorktrees());
      return code.createThread(creation, options);
    },
  });
  return creations;
}

/**
 * Starts a one-step Code run whose host dies as Code journals the new
 * worktree, and boots again with Git's lock on that folder still in place.
 */
async function runCutAtCheckout(host: RealWorkflowHost) {
  const crash = crashAtCheckoutRecord(host);
  const { definitionId, runId } = await host.startCodeStep("[fx:code-creation]");
  const folder = await crash.died;
  expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);
  vi.restoreAllMocks();
  return { definitionId, runId, folder, threadId: scriptedWorkflowNewThreadId(runId, 1, 1) };
}

function pauseVersion(host: RealWorkflowHost, runId: string): number {
  const pause = runOf(host, runId).pause;
  if (pause === undefined) throw new Error("the run is not paused");
  return pause.version;
}

describe("a Code step's thread creation on the real host", () => {
  it("a cancel committed before the creation starts no remote fetch", async () => {
    let cancelAt: string | undefined;
    let cancelRun = "";
    let creations = 0;
    const host = await codeHost((setUp) => {
      setUp.wrapCode = (code) => ({
        ...code,
        // The adapter reads the step's thread first, before it asks the fence
        // and calls Code: a cancel committed here lands before the creation.
        readThread: (threadId) => {
          if (threadId === cancelAt) {
            cancelAt = undefined;
            const outcome = host.engine.driver.command({
              kind: "cancel",
              runId: cancelRun,
              commandId: "cancel-before-creation",
              principal: PERSON,
            });
            expect(outcome.status).toBe("done");
          }
          return code.readThread(threadId);
        },
        createThread: (creation, options) => {
          creations += 1;
          return code.createThread(creation, options);
        },
      });
    });
    const origin = await loggedOrigin(host);
    const definitionId = host.enable("code-step", "auto", PERSON, host.checkoutProjectId);
    const runId = await host.startRun(definitionId);
    cancelRun = runId;
    cancelAt = scriptedWorkflowNewThreadId(runId, 1, 1);
    host.script(runId).agent("code-step", { brief: BRIEF });
    await waitForEvent(host, runId, "run-ended");
    await host.engine.driver.idle();

    expect(cancelAt).toBeUndefined();
    expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);
    expect(eventsNamed(host, runId, "launch-refused")[0]?.payload).toMatchObject({
      cause: "cancelled",
      phase: "creation",
    });
    expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload.reason).toBe("cancelled");
    expect(runOf(host, runId).ended?.payload.outcome).toBe("cancelled");
    expect(creations).toBe(0);
    expect(await host.codeWorktrees()).toEqual([]);
    expect(host.provider.requests).toHaveLength(0);
    expect(existsSync(origin.log)).toBe(false);

    // The log sees a fetch when one is made.
    await git("-C", host.codeRoot, "fetch", "--quiet", "origin");
    expect(readFileSync(origin.log, "utf8").trim().split("\n")).toEqual(["fetch"]);
  }, 60_000);

  it("a new-thread Code claim with no thread reads as unsent while its folder is still left", async () => {
    const host = await codeHost();
    const { runId, folder, threadId } = await runCutAtCheckout(host);
    await reboot(host);
    await waitForEvent(host, runId, "paused");
    await host.engine.driver.idle();

    // Host start could not remove the folder either; the claim's evidence is the thread alone.
    expect(await host.codeWorktrees()).toEqual([folder]);
    expect(host.engine.host.code?.readThread(threadId)).toBeUndefined();
    expect(eventsNamed(host, runId, "launch-unsent")).toHaveLength(1);
    expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload).toMatchObject({
      proof: "absent",
    });
    expect(runOf(host, runId).pause?.payload.reason).toBe("checkout-pending");
    expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);
    expect(host.provider.requests).toHaveLength(0);

    // A second boot reads the same and appends nothing.
    const names = host.names(runId);
    await reboot(host);
    await host.settle(runId);
    expect(host.names(runId)).toEqual(names);
    expect(await host.codeWorktrees()).toEqual([folder]);
    expect(host.provider.requests).toHaveLength(0);
  }, 120_000);

  it("a crash during the cleanup of an aborted Code creation is recovered before the step creates that thread again", async () => {
    const host = await codeHost();
    const { runId, folder, threadId } = await runCutAtCheckout(host);
    // The crash cut the cleanup short; nothing holds the folder on the next boot.
    await unlockWorktree(host, folder);
    const creations = creationsOf(host);
    await reboot(host);
    await waitForEvent(host, runId, "step-settled");
    await host.engine.driver.idle();

    // The step created its thread once more, and only after the left folder was
    // gone; the new worktree takes the same place, as the thread id is the same.
    expect(creations).toEqual([[]]);
    expect(host.engine.host.code?.readThread(threadId)).toBeDefined();
    expect(await host.codeWorktrees()).toEqual([folder]);
    expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload).toMatchObject({
      proof: "absent",
    });
    expect(runOf(host, runId).steps[0]?.attempts[0]?.settled?.payload.outcome).toBe("done");
    expect(host.provider.requests).toHaveLength(1);

    // A second boot reads the same and appends nothing.
    const names = host.names(runId);
    const worktrees = await host.codeWorktrees();
    host.wrapCode = undefined;
    await reboot(host);
    await host.settle(runId);
    expect(host.names(runId)).toEqual(names);
    expect(await host.codeWorktrees()).toEqual(worktrees);
    expect(host.provider.requests).toHaveLength(1);
  }, 120_000);

  it("a folder that cannot be removed pauses the run as checkout-pending and names it, and Continue creates once it is gone", async () => {
    const host = await codeHost();
    const { runId, folder, threadId } = await runCutAtCheckout(host);
    const creations = creationsOf(host);
    await reboot(host);
    await waitForEvent(host, runId, "paused");
    await host.engine.driver.idle();

    const pause = runOf(host, runId).pause?.payload;
    expect(pause?.reason).toBe("checkout-pending");
    expect(pause?.message).toContain(folder.split("/").at(-1));
    expect(creations).toEqual([]);

    // Continue while the folder is still there asks Code again and pauses again.
    const first = host.engine.driver.command({
      kind: "continue",
      runId,
      commandId: "continue-held",
      principal: PERSON,
      pausedAt: pauseVersion(host, runId),
    });
    expect(first.status).toBe("done");
    await host.settle(runId);
    await vi.waitFor(() => expect(runOf(host, runId).pause).toBeDefined(), WAIT);
    expect(runOf(host, runId).pause?.payload.reason).toBe("checkout-pending");
    expect(creations).toEqual([]);

    await removeWorktreeByHand(host, folder);
    const second = host.engine.driver.command({
      kind: "continue",
      runId,
      commandId: "continue-removed",
      principal: PERSON,
      pausedAt: pauseVersion(host, runId),
    });
    expect(second.status).toBe("done");
    await waitForEvent(host, runId, "step-settled");
    await host.engine.driver.idle();

    expect(creations).toEqual([[]]);
    expect(host.engine.host.code?.readThread(threadId)).toBeDefined();
    expect(await host.codeWorktrees()).toHaveLength(1);
    expect(runOf(host, runId).steps[0]?.attempts[0]?.settled?.payload.outcome).toBe("done");
    expect(host.provider.requests).toHaveLength(1);
  }, 120_000);

  it("a cancel before any replacement claim ends the run without waiting on a folder, and the page names the folder left", async () => {
    const host = await codeHost();
    const { runId, folder } = await runCutAtCheckout(host);
    const creations = creationsOf(host);
    await reboot(host);
    await waitForEvent(host, runId, "paused");
    await host.engine.driver.idle();
    expect(runOf(host, runId).pause?.payload.reason).toBe("checkout-pending");

    const outcome = host.engine.driver.command({
      kind: "cancel",
      runId,
      commandId: "cancel-pending",
      principal: PERSON,
    });
    expect(outcome.status).toBe("done");
    await waitForEvent(host, runId, "run-ended");
    await host.engine.driver.idle();

    const ended = runOf(host, runId).ended?.payload;
    expect(ended?.outcome).toBe("cancelled");
    expect(ended?.reason).toContain(
      "This folder could not be removed. Octant removes it when it next starts:",
    );
    expect(ended?.reason).toContain(folder.split("/").at(-1));
    expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);
    expect(creations).toEqual([]);
    expect(await host.codeWorktrees()).toEqual([folder]);
    expect(host.provider.requests).toHaveLength(0);
  }, 120_000);

  it("a step whose branch is already taken pauses naming the branch and the way out, and Continue creates once the branch is deleted", async () => {
    const branches: string[] = [];
    const host = await codeHost((setUp) => {
      setUp.wrapCode = (code) => ({
        ...code,
        createThread: async (creation, options) => {
          // The branch Code derives from the thread id exists already, as it
          // does once a folder deleted outside Git is pruned and its branch stays.
          const branch = `octant/${creation.threadId.replace(/-/g, "").slice(0, 12)}`;
          if (branches.length === 0) await git("-C", setUp.codeRoot, "branch", branch, "main");
          branches.push(branch);
          return code.createThread(creation, options);
        },
      });
    });
    const { runId } = await host.startCodeStep("[fx:code-creation]");
    await waitForEvent(host, runId, "paused");
    await host.engine.driver.idle();

    const branch = branches[0];
    const pause = runOf(host, runId).pause?.payload;
    expect(pause?.reason).toBe("turn-refused");
    expect(pause?.message).toBe(
      `The branch ${branch} for the step's thread already exists, so the thread was not created. ` +
        "Retry starts the step on a new thread and keeps the branch and any commit on it. " +
        `To use this thread, delete the branch, then press Continue: git branch -D ${branch} discards any commit only that branch holds. ` +
        "Cancel ends the run.",
    );

    await git("-C", host.codeRoot, "branch", "-D", String(branch));
    const outcome = host.engine.driver.command({
      kind: "continue",
      runId,
      commandId: "continue-deleted",
      principal: PERSON,
      pausedAt: pauseVersion(host, runId),
    });
    expect(outcome.status).toBe("done");
    await waitForEvent(host, runId, "step-settled");
    await host.engine.driver.idle();

    expect(branches).toEqual([branch, branch]);
    expect(runOf(host, runId).steps[0]?.attempts[0]?.settled?.payload.outcome).toBe("done");
    expect(host.provider.requests).toHaveLength(1);
  }, 120_000);

  it("a damaged receipt of another thread does not hold an unlinked claim after a restart", async () => {
    const host = await codeHost();
    const { runId, folder, threadId } = await runCutAtCheckout(host);
    await unlockWorktree(host, folder);
    const damaged = await damagedReceiptOf(host, randomUUID(), randomUUID());
    await reboot(host);
    await waitForEvent(host, runId, "step-settled");
    await host.engine.driver.idle();

    expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload).toMatchObject({
      proof: "absent",
    });
    expect(runOf(host, runId).pause).toBeUndefined();
    expect(runOf(host, runId).steps[0]?.attempts[0]?.settled?.payload.outcome).toBe("done");
    expect(host.engine.host.code?.readThread(threadId)).toBeDefined();
    expect(await host.codeWorktrees()).toHaveLength(1);
    expect(host.provider.requests).toHaveLength(1);
    // The other thread's files are left as they were.
    for (const file of damaged) expect(existsSync(file)).toBe(true);
  }, 120_000);
});
