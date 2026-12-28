import {
  PROJECT_CREATION,
  THREAD_COMMAND,
  THREAD_HEADERS,
} from "@octant/contracts/thread-protocol";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { LOCAL_HOST_ID, type ProviderExecutionPolicy } from "@octant/contracts";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import {
  FIXTURE_MODEL,
  devicePrincipal,
  type RealWorkflowHost,
} from "./scriptedWorkflowRealHost.test-support";

/*
 * Real checkout turns on a booted workflow host: a checkout Project on a git folder,
 * a checkout thread on the fixture provider, and turns started through the host's
 * own Code routes as a window and as a device paired at Full. The Code
 * builders, the provider path and the tool set are the host's; nothing here
 * calls them directly. It is kept apart from the folder turn support so each
 * can be folded into whatever else drives checkout turns.
 */

const run = promisify(execFile);
const HOST_URL = "http://127.0.0.1:13773";

/** A checkout Project on a git folder the host holds, and the checkout a thread binds. */
export interface CodeFixtureProject {
  readonly projectId: string;
  readonly folder: string;
  readonly bindingRevisionId: string;
  readonly repositoryId: string;
  readonly checkoutId: string;
}

export type CheckoutTurnScope = "window" | { readonly device: string };

function record(value: unknown): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null) {
    throw new Error(`Expected an object, got ${JSON.stringify(value)}.`);
  }
  return value as Readonly<Record<string, unknown>>;
}

/** Creates a checkout Project over a new git folder with one commit, and prepares its checkout. */
export async function createCheckoutProject(host: RealWorkflowHost): Promise<CodeFixtureProject> {
  const folder = join(host.directory, "code-project");
  await mkdir(folder, { recursive: true });
  const git = (...args: string[]) =>
    run("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", ...args], {
      cwd: folder,
    });
  await git("init", "--initial-branch=main");
  await writeFile(join(folder, "README.md"), "fixture\n");
  await git("add", "README.md");
  await git("commit", "-m", "Start");
  const receipt = record(
    await host.boot.json("/api/desktop/project-binding-receipts", "POST", {
      windowId: host.windowId,
      projectType: "code",
      path: folder,
    }),
  );
  const projectId = randomUUID();
  const created = record(
    await host.boot.json("/api/projects/commands", "POST", {
      kind: PROJECT_CREATION.createCheckout,
      projectId,
      expectedVersion: 0,
      hostId: LOCAL_HOST_ID,
      name: "Code tool turn",
      receiptId: receipt["receiptId"],
    }),
  );
  if (created["kind"] !== PROJECT_CREATION.checkoutCreated) {
    throw new Error(`The checkout Project was not created: ${JSON.stringify(created)}`);
  }
  // The window shows the Project, as opening it in a pane does; its Code routes admit only that.
  const shell = record(await host.boot.json("/api/shell/bootstrap", "POST"));
  await host.boot.json("/api/shell/commands", "POST", {
    kind: "apply-workspace-operation",
    windowId: host.windowId,
    expectedVersion: shell["workspaceVersion"],
    operation: {
      kind: "switch-project-surface",
      mode: "code",
      surface: {
        kind: "project",
        id: randomUUID(),
        projectId,
        mode: "code",
        title: "Code tool turn",
      },
    },
  });
  const prepared = record(
    await host.boot.json("/api/code/commands", "POST", {
      kind: "prepare-code-project-checkout",
      projectId,
    }),
  );
  const checkout = record(prepared["checkout"]);
  if (prepared["kind"] !== "checkout-prepared") {
    throw new Error(`The checkout was not prepared: ${JSON.stringify(prepared)}`);
  }
  // The workflow service reads this Project's workflow files from its own folder.
  host.otherProjectRoots.set(projectId, folder);
  host.toolService.held.add(projectId);
  return {
    projectId,
    folder,
    bindingRevisionId: String(prepared["bindingRevisionId"]),
    repositoryId: String(checkout["repositoryId"]),
    checkoutId: String(checkout["id"]),
  };
}

/** A checkout thread on the fixture provider at the posture given; returns its id. */
export async function createCheckoutThread(
  host: RealWorkflowHost,
  project: CodeFixtureProject,
  executionPolicy: ProviderExecutionPolicy = "approval-gated",
): Promise<string> {
  const now = new Date().toISOString();
  const threadId = randomUUID();
  const created = record(
    await host.boot.json("/api/code/commands", "POST", {
      kind: THREAD_COMMAND.checkout.create,
      thread: {
        id: threadId,
        projectId: project.projectId,
        bindingRevisionId: project.bindingRevisionId,
        repositoryId: project.repositoryId,
        checkoutId: project.checkoutId,
        title: "Code tool turn",
        lifecycle: "active",
        providerInstanceId: host.providerInstanceId,
        modelId: FIXTURE_MODEL,
        executionPolicy,
        permissionPersistence: "current-session",
        deliveryTarget: {
          branchIntent: "main",
          remoteName: "origin",
          proposedBaseRepository: "example/fixture",
          proposedBaseBranch: "main",
          outcomeKind: "local-implementation",
          confirmedAt: now,
        },
        version: 1,
        createdAt: now,
        updatedAt: now,
      },
    }),
  );
  if (created["kind"] !== "thread-created") {
    throw new Error(`The checkout thread was not created: ${JSON.stringify(created)}`);
  }
  return threadId;
}

/** Sends one request to the host as the scope given; a device's goes through its bound principal. */
async function send(
  host: RealWorkflowHost,
  scope: CheckoutTurnScope,
  path: string,
  init: {
    readonly method: "POST" | "PUT";
    readonly headers?: Record<string, string>;
    readonly body: string;
  },
): Promise<unknown> {
  if (scope === "window") return host.windowRequest(path, init);
  const request = new Request(`${HOST_URL}${path}`, init);
  bindPrincipalRouteContext(request, {
    principal: devicePrincipal(scope.device),
    scopeId: scope.device as never,
    abortSignal: host.deviceSessionSignal,
  });
  const response = await host.dispatchBound(request);
  return response.json();
}

/**
 * Starts a checkout turn on `threadId` under the scope given, through the host's
 * Code routes: the prompt is staged as evidence, then the turn is started.
 * Returns the operation id the turn runs under.
 */
export async function startCheckoutTurnAs(
  host: RealWorkflowHost,
  project: CodeFixtureProject,
  scope: CheckoutTurnScope,
  threadId: string,
  prompt: string,
): Promise<string> {
  const reference = await send(host, scope, "/api/code/evidence", {
    method: "PUT",
    headers: {
      "content-type": "text/plain; charset=utf-8",
      [THREAD_HEADERS.checkout.threadId]: threadId,
    },
    body: prompt,
  });
  if (record(reference)["contentId"] === undefined) {
    throw new Error(`The prompt was not staged: ${JSON.stringify(reference)}`);
  }
  const operationId = randomUUID();
  const started = record(
    await send(host, scope, "/api/code/commands", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "start-provider-turn",
        operationId,
        threadId,
        checkoutId: project.checkoutId,
        sessionId: randomUUID(),
        prompt: reference,
      }),
    }),
  );
  if (started["kind"] !== "provider-turn-state") {
    throw new Error(`The checkout turn did not start: ${JSON.stringify(started)}`);
  }
  return operationId;
}
