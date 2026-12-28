import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { THREAD_STREAM_BY_ROUTE } from "@octant/contracts/thread-route";
import type { ThreadWithCheckout, ImageJob, WindowId } from "@octant/contracts";
import { decodeImageGenerationScopeId } from "@octant/contracts";
import { OCTANT_REQUEST_SECRET_TOOL } from "@octant/contracts/credential-request";
import type { CredentialOperation } from "@octant/plugin-host/ports/credential-request";
import type { CredentialRequests } from "../credentials/credentialRequests";
import { registeredCredentialOperations } from "../credentials/credentialRequestTools";
import { createCredentialTool } from "../credentials/credentialTool";
import { createThreadImageAgentTools } from "../image/imageAgentTools";
import {
  createSendToUserTools,
  type MidTurnMessageDeliveryResult,
} from "../midTurnMessage/sendToUserTools";
import type { ProjectMemoryAccess } from "../projectMemory/projectMemoryAccess";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";
import { isRoutineHostScope, ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import type { ThreadSecretOperations } from "../threadSecrets/threadSecretTools";
import {
  whileChildHolds,
  whileChildRuns,
  type AgentRunChildResources,
  type AgentRunChildToolHost,
} from "./agentRunChildTools";

/**
 * `octant_memory` for a child of a thread in a Project. Reads are open; a
 * write follows the rule its parent's does, at the child's own level, and one
 * that needs confirming is refused where nobody is at the child's window. An
 * entry written with nobody asked names the run that wrote it.
 */
export function childMemoryTools(input: {
  readonly host: AgentRunChildToolHost;
  readonly memory: Pick<ProjectMemoryAccess, "toolsFor">;
}): AppManagedToolSet | undefined {
  const { host } = input;
  return whileChildHolds(
    host,
    input.memory.toolsFor({
      // With no window the host's own scope stands in, where nobody confirms.
      windowId: host.window() ?? ROUTINE_HOST_SCOPE_ID,
      mode: host.mode,
      threadId: host.parentThreadId,
      writerId: host.runId,
      projectId: host.projectId === undefined ? undefined : String(host.projectId),
      nobodyToConfirm: () => !host.attended(),
      writeRefusal: () =>
        host.executionPolicy === "plan"
          ? "This child run is read-only, so it cannot change Project memory. Mention the change in your reply instead."
          : undefined,
      fullAccess: () => host.executionPolicy === "full-access",
    }),
  );
}

type ImageToolInput = Parameters<typeof createThreadImageAgentTools>[0];

/**
 * `octant_create_image` for an attended child outside Plan. The card and the
 * finished images are the parent thread's, where the person is; the child may
 * revise, save and reference only images it made itself and files of its own
 * folder.
 */
export function childImageTools(
  input: Omit<
    ImageToolInput,
    "windowId" | "threadKind" | "scopeId" | "unattended" | "fullAccess" | "refusal" | "save"
  > & {
    readonly host: AgentRunChildToolHost;
    readonly saveUnder: (folder: string) => NonNullable<ImageToolInput["save"]>["write"];
  },
): AppManagedToolSet | undefined {
  const { host, saveUnder, ...image } = input;
  const windowId = host.window();
  if (!host.attended() || host.mode === THREAD_ROUTE.text || windowId === undefined)
    return undefined;
  const { folder } = host;
  const made = new Set<string>();
  const own = (jobs: ReadonlyArray<ImageJob>) => jobs.filter((job) => made.has(String(job.id)));
  return whileChildHolds(
    host,
    createThreadImageAgentTools({
      ...image,
      windowId,
      threadKind: THREAD_STREAM_BY_ROUTE[host.mode],
      scopeId: decodeImageGenerationScopeId(host.parentThreadId),
      jobs: {
        enqueue: async (job) => {
          const queued = await image.jobs.enqueue(job);
          made.add(String(queued.id));
          return queued;
        },
        listByScope: (scopeId) => own(image.jobs.listByScope(scopeId)),
        whenTerminal: (jobId) => image.jobs.whenTerminal(jobId),
        readArtifact: (jobId, attachmentId) => image.jobs.readArtifact(jobId, attachmentId),
      },
      fullAccess: () => host.executionPolicy === "full-access",
      refusal: () =>
        host.current() && host.attended()
          ? undefined
          : "This child run can no longer generate images.",
      ...(folder === undefined || !host.authority.filesystem
        ? {}
        : {
            save: {
              posture: () =>
                !host.current()
                  ? "refuse"
                  : host.executionPolicy === "approval-gated"
                    ? "ask"
                    : "allow",
              write: saveUnder(folder),
            },
          }),
    }),
  );
}

/**
 * `octant_credential` and `octant_request_secret` for an attended Code or Work
 * child outside Plan.
 *
 * Registered operations stay Code-only and open a one-use card on the parent's
 * conversation; saved commands stay withheld from children. When `secrets` is
 * supplied, the child may request its own isolated secrets via
 * `octant_request_secret` (and run commands with them via `run-with-secret` in
 * Code): the card appears on the parent thread where the person answers it,
 * the granted values stay strictly keyed to the child's run id, and everything
 * it held is revoked when the child settles or loses authority.
 */
export function childCredentialTools(input: {
  readonly host: AgentRunChildToolHost;
  readonly service: CredentialRequests;
  readonly operations: () => ReadonlyArray<CredentialOperation>;
  readonly readParent: () => ThreadWithCheckout | undefined;
  readonly windowCurrent: (windowId: WindowId) => boolean;
  readonly secrets?: ThreadSecretOperations | undefined;
  readonly resources?: AgentRunChildResources | undefined;
  /** False when the parent's allowlist permits `octant_request_secret` only. */
  readonly allowCredentialTool?: boolean | undefined;
}): AppManagedToolSet | undefined {
  const { host, secrets } = input;
  const windowId = host.window();
  if (!host.attended() || windowId === undefined) return undefined;
  const parent = host.mode === THREAD_ROUTE.checkout ? input.readParent() : undefined;
  const registered =
    host.mode === THREAD_ROUTE.checkout &&
    parent !== undefined &&
    input.allowCredentialTool !== false
      ? registeredCredentialOperations({
          service: input.service,
          windowId: String(windowId),
          thread: parent,
          // The card waits on the parent's thread at the child's own level.
          readThread: () => {
            const thread = input.readParent();
            return thread === undefined || !host.current()
              ? undefined
              : { ...thread, executionPolicy: host.executionPolicy };
          },
          operations: input.operations,
          windowCurrent: () => {
            const owner = host.window();
            return (
              owner !== undefined &&
              String(owner) === String(windowId) &&
              input.windowCurrent(owner)
            );
          },
        })
      : undefined;
  if (registered === undefined && secrets === undefined) return undefined;
  const composed = createCredentialTool({
    ...(registered === undefined ? {} : { registered }),
    ...(secrets === undefined ? {} : { secrets }),
  });
  const tools: AppManagedToolSet =
    input.allowCredentialTool === false && secrets !== undefined
      ? {
          ...composed,
          definitions: composed.definitions.filter(
            (definition) => definition.name === OCTANT_REQUEST_SECRET_TOOL.name,
          ),
          execute: (call) =>
            call.name === OCTANT_REQUEST_SECRET_TOOL.name
              ? composed.execute(call)
              : Promise.resolve({
                  result: {
                    error: "tool-not-allowed",
                    message: "octant_credential is not allowed.",
                  },
                  isError: true,
                }),
        }
      : composed;
  if (tools.definitions.length === 0) return undefined;
  if (secrets !== undefined && input.resources !== undefined) {
    return whileChildRuns({
      host,
      resources: input.resources,
      tools,
      acquire: () => async () => {
        secrets.close();
      },
    });
  }
  return whileChildHolds(host, tools);
}

/**
 * `octant_send_to_user` for a child run with a live person-facing window.
 * Plan-safe: writes a sanitized notice to the child's live conversation so the
 * person gets immediate heads-ups (for example, before a 1Password prompt or
 * long staging step) without waiting for the child to finish.
 */
export function childSendToUserTools(input: {
  readonly host: AgentRunChildToolHost;
  readonly deliver: (
    message: string,
  ) => Promise<MidTurnMessageDeliveryResult> | MidTurnMessageDeliveryResult;
}): AppManagedToolSet | undefined {
  const { host } = input;
  const windowId = host.window();
  if (windowId === undefined || isRoutineHostScope(windowId)) return undefined;
  return whileChildHolds(
    host,
    createSendToUserTools({
      deliver: input.deliver,
    }),
  );
}

/**
 * The child runs `octant_computer` was composed for, by run id. A run keeps
 * its entry for as long as it holds its grant, however many others are
 * composed; one that ended or lost its grant is dropped at the next
 * composition. A run is composed only while it is starting, so a run being
 * started is never dropped.
 */
export class ChildComputerOwners {
  readonly #hosts = new Map<string, AgentRunChildToolHost>();

  hold(host: AgentRunChildToolHost): void {
    for (const [runId, held] of this.#hosts) if (!held.current()) this.#hosts.delete(runId);
    this.#hosts.set(host.runId, host);
  }

  get(runId: string): AgentRunChildToolHost | undefined {
    return this.#hosts.get(runId);
  }
}

/**
 * `octant_computer` for an attended child outside Plan, as its own owner: no
 * grant of its parent's covers it, and its grants and screen reservation end
 * with the run.
 */
export function childComputerTools(input: {
  readonly host: AgentRunChildToolHost;
  readonly resources: AgentRunChildResources;
  readonly tools: AppManagedToolSet | undefined;
}): AppManagedToolSet | undefined {
  const { host, tools } = input;
  if (tools === undefined || !host.attended()) return undefined;
  return whileChildRuns({
    host,
    resources: input.resources,
    tools,
    acquire: () => async () => {
      await tools.execute({
        name: "octant_computer",
        inputJson: JSON.stringify({ operation: "stop" }),
      });
    },
  });
}
