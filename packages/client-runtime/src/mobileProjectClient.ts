import { PROJECT_CREATION, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  LOCAL_HOST_ID,
  ProjectCommandResult,
  decodeHostAnswer,
  decodeProjectCommand,
} from "@octant/contracts";
import { newMobileProjectId, requestDecoded } from "./mobileGithubCloneClient";
import type { MobileRemoteTransport } from "./mobileInboxClient";

/** The host's limit on a Project's name. */
export const MOBILE_PROJECT_NAME_MAX = 120;

/** What a Project is made from: a memory Project from a name, the others from a folder's receipt. */
export type MobileProjectDraft =
  | { readonly kind: typeof THREAD_ROUTE.text; readonly name: string }
  | { readonly kind: typeof THREAD_ROUTE.folder; readonly name: string; readonly receiptId: string }
  | {
      readonly kind: typeof THREAD_ROUTE.checkout;
      readonly name: string;
      readonly receiptId: string;
      /** Makes the folder a Git repository first where it is not one. */
      readonly initializeGit: boolean;
    };

export type MobileProjectAdded =
  | { readonly status: "created"; readonly projectId: string; readonly name: string }
  /** An active checkout Project already holds the folder; nothing was made. */
  | { readonly status: "already-added"; readonly projectId: string; readonly name: string }
  /** The computer runs an Octant from before a folder could be recognised. */
  | { readonly status: "outdated" }
  | { readonly status: "refused"; readonly message: string }
  | { readonly status: "unavailable"; readonly message: string };

/** What the host says when it cannot read a command, before it tries anything. */
const COMMAND_NOT_READ = "Project command is invalid.";

/**
 * Adds one Project on a paired computer. A receipt is good for one attempt,
 * so after any answer but `created` a folder has to be chosen again.
 */
export async function addMobileProject(
  transport: MobileRemoteTransport,
  draft: MobileProjectDraft,
): Promise<MobileProjectAdded> {
  let body: string;
  try {
    const common = {
      projectId: newMobileProjectId(),
      expectedVersion: 0,
      hostId: LOCAL_HOST_ID,
      name: draft.name.trim(),
    };
    body = JSON.stringify(
      decodeProjectCommand(
        draft.kind === THREAD_ROUTE.text
          ? { kind: PROJECT_CREATION.createMemory, ...common }
          : draft.kind === THREAD_ROUTE.folder
            ? { kind: PROJECT_CREATION.createFolder, ...common, receiptId: draft.receiptId }
            : {
                kind: PROJECT_CREATION.createCheckout,
                ...common,
                receiptId: draft.receiptId,
                skipIfAlreadyAProject: true,
                ...(draft.initializeGit ? { initializeGit: true } : {}),
              },
      ),
    );
  } catch {
    return { status: "refused", message: "This Project could not be read. Check its name." };
  }
  const outcome = await requestDecoded(
    transport,
    { method: "POST", path: "/api/projects/commands", contentType: "application/json", body },
    decodeHostAnswer(ProjectCommandResult),
    {
      refused: "This computer does not let this phone add a Project.",
      unavailable: "This computer could not add the Project.",
    },
  );
  if (outcome.status === "refused" && outcome.message === COMMAND_NOT_READ) {
    return { status: "outdated" };
  }
  if (outcome.status !== "ready") return outcome;
  const result = outcome.value;
  if (
    result.kind === PROJECT_CREATION.checkoutAlreadyAdded &&
    draft.kind === THREAD_ROUTE.checkout
  ) {
    return {
      status: "already-added",
      projectId: String(result.project.id),
      name: result.project.name,
    };
  }
  if (
    (result.kind === PROJECT_CREATION.memoryCreated ||
      result.kind === PROJECT_CREATION.folderCreated ||
      result.kind === PROJECT_CREATION.checkoutCreated) &&
    result.project.type === draft.kind
  ) {
    return { status: "created", projectId: String(result.project.id), name: result.project.name };
  }
  return { status: "unavailable", message: "This computer gave an answer this phone cannot read." };
}
