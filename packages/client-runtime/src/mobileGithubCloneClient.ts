import { PROJECT_CREATION } from "@octant/contracts/thread-protocol";
import {
  AggregateVersion,
  LOCAL_HOST_ID,
  ProjectCommandResult,
  decodeBindingReceiptId,
  decodeGithubCatalogueReadRequest,
  decodeGithubCloneCommand,
  decodeHostAnswer,
  decodeProjectId,
  GithubCatalogueReadResponse,
  GithubCloneCommandResponse,
  GithubCloneOperationList,
  GithubProfileList,
  type GithubCatalogueReadRequest,
  type GithubCloneCommand,
} from "@octant/contracts";
import {
  FolderBrowseResult,
  FolderSelectionResult,
  type FolderBrowseRequest,
  type FolderSelectionRequest,
} from "@octant/contracts/folder-browse";
import { Schema } from "effect";
import type { MobileRemoteTransport } from "./mobileInboxClient";

export type MobileGithubResult<T> =
  | { readonly status: "ready"; readonly value: T }
  | { readonly status: "refused"; readonly message: string }
  | { readonly status: "unavailable"; readonly message: string };

export type MobileCreateCodeProjectResult =
  | { readonly status: "created"; readonly projectId: string; readonly name: string }
  | { readonly status: "refused"; readonly message: string }
  | { readonly status: "unavailable"; readonly message: string };

/**
 * Lists all signed-in `gh` profiles on one paired computer. Only a phone the
 * computer's own person paired at Full can read this route; narrower pairings
 * and hub guests fail closed with `refused`.
 */
export async function listMobileGithubProfiles(
  transport: MobileRemoteTransport,
  signal?: AbortSignal,
): Promise<MobileGithubResult<GithubProfileList>> {
  return requestDecoded(
    transport,
    {
      method: "GET",
      path: "/api/github/profiles",
      ...(signal === undefined ? {} : { signal }),
    },
    decodeHostAnswer(GithubProfileList),
    {
      refused: "This computer only lets a full-access paired device list its GitHub profiles.",
      unavailable: "This computer could not list its connected GitHub profiles.",
    },
  );
}

/** Reads a repository catalogue page or single repository through one paired computer's `gh` profile. */
export async function readMobileGithubCatalogue(
  transport: MobileRemoteTransport,
  request: GithubCatalogueReadRequest,
  signal?: AbortSignal,
): Promise<MobileGithubResult<GithubCatalogueReadResponse>> {
  let validated: GithubCatalogueReadRequest;
  try {
    validated = decodeGithubCatalogueReadRequest(request);
  } catch {
    return { status: "refused", message: "The repository search request was invalid." };
  }
  return requestDecoded(
    transport,
    {
      method: "POST",
      path: "/api/github/catalogue/reads",
      contentType: "application/json",
      body: JSON.stringify(validated),
      ...(signal === undefined ? {} : { signal }),
    },
    decodeHostAnswer(GithubCatalogueReadResponse),
    {
      refused: "This computer does not allow this phone to browse its GitHub repositories.",
      unavailable: "This computer could not read its GitHub repositories right now.",
    },
  );
}

/** Sends a validated managed-clone command (single, batch, confirm, attach, or cancel) to a paired computer. */
export async function executeMobileGithubClone(
  transport: MobileRemoteTransport,
  command: GithubCloneCommand,
  signal?: AbortSignal,
): Promise<MobileGithubResult<GithubCloneCommandResponse>> {
  let validated: GithubCloneCommand;
  try {
    validated = decodeGithubCloneCommand(command);
  } catch {
    return { status: "refused", message: "The clone command was invalid." };
  }
  return requestDecoded(
    transport,
    {
      method: "POST",
      path: "/api/github/clone/commands",
      contentType: "application/json",
      body: JSON.stringify(validated),
      ...(signal === undefined ? {} : { signal }),
    },
    decodeHostAnswer(GithubCloneCommandResponse),
    {
      refused: "This computer only lets a full-access paired device clone repositories onto it.",
      unavailable: "This computer could not run the clone request right now.",
    },
  );
}

/** Lists bounded, redacted progress for active and recent managed-clone operations on a paired computer. */
export async function listMobileGithubCloneOperations(
  transport: MobileRemoteTransport,
  signal?: AbortSignal,
): Promise<MobileGithubResult<GithubCloneOperationList>> {
  return requestDecoded(
    transport,
    {
      method: "GET",
      path: "/api/github/clone/operations",
      ...(signal === undefined ? {} : { signal }),
    },
    decodeHostAnswer(GithubCloneOperationList),
    {
      refused: "This computer does not share clone progress with this phone.",
      unavailable: "This computer could not report clone progress right now.",
    },
  );
}

/** Lists subdirectories inside a browsable parent folder on a paired computer. */
export async function browseMobileFolders(
  transport: MobileRemoteTransport,
  request: FolderBrowseRequest,
  signal?: AbortSignal,
): Promise<MobileGithubResult<FolderBrowseResult>> {
  return requestDecoded(
    transport,
    {
      method: "POST",
      path: "/api/folders/browse",
      contentType: "application/json",
      body: JSON.stringify(request),
      ...(signal === undefined ? {} : { signal }),
    },
    decodeHostAnswer(FolderBrowseResult),
    {
      refused: "This computer only lets a full-access paired device browse its folders.",
      unavailable: "This computer could not list folders right now.",
    },
  );
}

/** Selects one folder on a paired computer and returns its one-time host binding receipt. */
export async function selectMobileFolder(
  transport: MobileRemoteTransport,
  request: FolderSelectionRequest,
  signal?: AbortSignal,
): Promise<MobileGithubResult<FolderSelectionResult>> {
  return requestDecoded(
    transport,
    {
      method: "POST",
      path: "/api/folders/select",
      contentType: "application/json",
      body: JSON.stringify(request),
      ...(signal === undefined ? {} : { signal }),
    },
    decodeHostAnswer(FolderSelectionResult),
    {
      refused: "This computer only lets a full-access paired device choose a destination folder.",
      unavailable: "This computer could not select that folder right now.",
    },
  );
}

/** Turns a clone-issued one-time binding receipt into an ordinary checkout Project on that computer. */
export async function createMobileCodeProject(
  transport: MobileRemoteTransport,
  input: {
    readonly projectId?: string;
    readonly name: string;
    readonly receiptId: string;
  },
  signal?: AbortSignal,
): Promise<MobileCreateCodeProjectResult> {
  let payload: unknown;
  try {
    const projectId = decodeProjectId(input.projectId ?? newMobileProjectId());
    const receiptId = decodeBindingReceiptId(input.receiptId);
    const name = input.name.trim();
    if (name === "") {
      return { status: "refused", message: "Project name cannot be empty." };
    }
    payload = {
      kind: PROJECT_CREATION.createCheckout,
      projectId,
      expectedVersion: Schema.decodeUnknownSync(AggregateVersion)(0),
      name,
      receiptId,
      hostId: LOCAL_HOST_ID,
    };
  } catch {
    return { status: "refused", message: "The Project binding receipt was invalid." };
  }
  const outcome = await requestDecoded(
    transport,
    {
      method: "POST",
      path: "/api/projects/commands",
      contentType: "application/json",
      body: JSON.stringify(payload),
      ...(signal === undefined ? {} : { signal }),
    },
    decodeHostAnswer(ProjectCommandResult),
    {
      refused: "This computer did not allow this phone to create a Project.",
      unavailable: "Cloned the repository, but this computer could not add the Project.",
    },
  );
  if (outcome.status !== "ready") return outcome;
  if (outcome.value.kind !== PROJECT_CREATION.checkoutCreated) {
    return {
      status: "unavailable",
      message: "Cloned the repository, but this computer returned an unexpected Project answer.",
    };
  }
  return {
    status: "created",
    projectId: String(outcome.value.project.id),
    name: outcome.value.project.name,
  };
}

/** One request to a paired computer, its answer read or its refusal worded. */
export async function requestDecoded<T>(
  transport: MobileRemoteTransport,
  init: Parameters<MobileRemoteTransport["authenticatedFetch"]>[0],
  decode: (value: unknown) => T,
  messages: { readonly refused: string; readonly unavailable: string },
): Promise<MobileGithubResult<T>> {
  let response: Response;
  try {
    response = await transport.authenticatedFetch(init);
  } catch {
    return { status: "unavailable", message: "This computer could not be reached." };
  }
  if (response.status === 401 || response.status === 403) {
    return { status: "refused", message: messages.refused };
  }
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const serverMessage =
      typeof body === "object" &&
      body !== null &&
      "message" in body &&
      typeof body.message === "string" &&
      body.message.trim() !== ""
        ? body.message
        : undefined;
    if (response.status === 400 || response.status === 404 || response.status === 409) {
      return { status: "refused", message: serverMessage ?? messages.refused };
    }
    return { status: "unavailable", message: serverMessage ?? messages.unavailable };
  }
  try {
    return { status: "ready", value: decode(body) };
  } catch {
    return { status: "unavailable", message: messages.unavailable };
  }
}

/** A fresh id for a Project this phone asks a computer to make. */
export function newMobileProjectId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
