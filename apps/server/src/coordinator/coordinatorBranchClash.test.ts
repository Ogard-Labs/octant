import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CheckoutSettings } from "@octant/contracts";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createManagedCheckoutThreadCreationPort } from "../checkout/managedCheckoutThreadCreation";
import { ManagedRootGrantStore } from "../checkout/managedRootGrantStore";
import { createManagedWorktreeNodePorts } from "../checkout/managedWorktreeNodePorts";
import { ManagedWorktreeReceiptStore } from "../checkout/managedWorktreeReceiptStore";
import { ManagedWorktreeService } from "../checkout/managedWorktreeService";
import {
  acrossProjectsWithPlanner,
  AWAY,
  AWAY_SCOPE,
  checkoutThread,
  codeProject,
  COORDINATOR,
  HOME_WORKER,
  NOW,
  PROVIDER,
  windowId,
} from "./coordinatorAcrossProjects.test-support";

const NEW_THREAD = "20000000-0000-4000-8000-0000000000aa";
let directory: string;
let close: (() => void) | undefined;

beforeEach(() => {
  directory = realpathSync(mkdtempSync(join(tmpdir(), "octant-branch-clash-")));
});
afterEach(() => {
  close?.();
  close = undefined;
  rmSync(directory, { recursive: true, force: true });
});

/** The other Project is a real repository, whose branch `mine` blocks every name below it. */
function clashing() {
  const root = join(directory, "repository");
  mkdirSync(root);
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  git("init", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@octant.test");
  writeFileSync(join(root, "a.txt"), "a\n");
  git("add", "a.txt");
  git("commit", "-m", "first");
  git("branch", "mine");
  const oid = git("rev-parse", "HEAD");

  const base = codeProject(AWAY);
  const binding = { ...(base as unknown as { binding: object }).binding, canonicalRoot: root };
  const project = { ...base, binding } as typeof base;
  const nodePorts = createManagedWorktreeNodePorts();
  const service = new ManagedWorktreeService({
    ...nodePorts,
    grants: new ManagedRootGrantStore(),
    receipts: new ManagedWorktreeReceiptStore({ dataDirectory: join(directory, "data") }),
    authority: {
      threadOnRecord: () => false,
      observeCleanupEligibility: async () => ({ status: "unavailable" as const }),
    },
  });
  const h = acrossProjectsWithPlanner(
    AWAY_SCOPE,
    {},
    createManagedCheckoutThreadCreationPort({
      readProject: () => project as never,
      service,
      repository: nodePorts.repository,
      clock: () => NOW as never,
    }),
  );
  close = h.close;
  h.base.projects.set(AWAY, project);
  h.base.settings = {
    coordinatorStarting: "propose-for-approval",
    worktrees: { byProject: { [AWAY]: { branchPrefix: "mine/" } } },
  } as unknown as CheckoutSettings;
  const { executeCode } = h.base.ports;
  Object.assign(h.base.ports, {
    executeCode: async (...input: Parameters<typeof executeCode>) => {
      const [callerWindow, command, context] = input;
      if (command.kind === "list-code-worktree-branch-names") throw new Error("Git is busy.");
      if (command.kind === THREAD_COMMAND.checkout.createManaged)
        return await h.threadService.execute(callerWindow, command, undefined, context);
      const answer = await executeCode(...input);
      return command.kind === "prepare-code-project-checkout"
        ? { ...answer, checkout: { head: { kind: "branch", name: "main", oid } } }
        : answer;
    },
  });
  h.restart();
  return { h, git };
}
type Host = ReturnType<typeof clashing>["h"];

async function propose(h: Host, fields: Record<string, unknown> = {}): Promise<string> {
  const answer = await h.coordinator().start({
    callerThreadId: COORDINATOR,
    windowId,
    fields: {
      operation: "start",
      title: "Fix it",
      prompt: "Fix the build.",
      projectId: AWAY,
      ...fields,
    },
    profileAllowsStart: true,
    scopeOrigin: {},
  });
  expect(answer).toMatchObject({ isError: false });
  return (answer.result as { proposalId: string }).proposalId;
}
const decide = (h: Host, id: string, command: Record<string, unknown>) =>
  h.planner().resolveProposal(windowId, { proposalId: id, expectedVersion: 1, ...command });

const approve = (h: Host, id: string) => {
  const { bindingRevisionId, deliveryTarget } = checkoutThread(COORDINATOR);
  return decide(h, id, {
    kind: "confirm-planner-work-proposal",
    creation: {
      kind: THREAD_COMMAND.checkout.createManaged,
      threadId: NEW_THREAD,
      projectId: AWAY,
      bindingRevisionId,
      title: "Fix it",
      providerInstanceId: PROVIDER,
      modelId: "model-a",
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
      deliveryTarget,
      sourceBranch: "main",
      startFromOrigin: false,
    },
  });
};
const TAKEN = expect.stringContaining("That branch name was taken");
const GONE = "The source branch does not exist. Choose another source branch and retry.";

describe("a worker's branch that clashes with a name the host could not list", () => {
  it("gives approved work back to the person with Git's reason and leaves nothing", async () => {
    const { h, git } = clashing();
    const id = await propose(h);
    expect(await approve(h, id)).toMatchObject({
      status: "refused",
      reason: "creation-not-started",
      message: TAKEN,
      nothingMade: true,
    });
    expect(h.planner().assignmentProposal(id)).toMatchObject({
      status: "pending",
      creationAttempt: { status: "failed", message: TAKEN },
    });
    expect(git("branch", "--format=%(refname:short)")).toBe("main\nmine");
  });

  it("puts work approved to start later on hold with the reason", async () => {
    const { h, git } = clashing();
    const id = await propose(h, { after: [HOME_WORKER] });
    expect((await decide(h, id, { kind: "queue-planner-work-proposal" })).status).toBe("queued");
    h.base.threads.set(HOME_WORKER, {
      ...h.base.threads.get(HOME_WORKER),
      completedAt: NOW,
    } as never);
    await h.coordinator().sweep();
    expect(h.planner().assignmentProposal(id)).toMatchObject({
      status: "pending",
      held: { reason: TAKEN },
    });
    expect(git("branch", "--format=%(refname:short)")).toBe("main\nmine");
  });

  it("starts from no other branch when the base the person read is gone", async () => {
    const { h, git } = clashing();
    git("branch", "-D", "mine");
    const id = await propose(h);
    git("branch", "-m", "main", "trunk");
    expect(await approve(h, id)).toMatchObject({
      status: "refused",
      message: GONE,
      nothingMade: true,
    });
    expect(h.planner().assignmentProposal(id)).toMatchObject({
      status: "pending",
      creationAttempt: { status: "failed", message: GONE },
    });
    expect(git("branch", "--format=%(refname:short)")).toBe("trunk");
  });
});
