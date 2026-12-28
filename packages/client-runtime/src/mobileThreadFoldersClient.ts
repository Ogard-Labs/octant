import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeHostAnswer, type ThreadRoute } from "@octant/contracts";
import {
  decodeThreadFolderCommand,
  ThreadFolderState,
  type ThreadFolderCommand,
} from "@octant/contracts/thread-folders";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import { changeMobileHostSettings } from "./mobileThreadViewsClient";

const PATH = "/api/thread-folders";
/** A computer files text threads in the Work list. */
const LISTS: ReadonlyArray<ThreadRoute> = [THREAD_ROUTE.folder, THREAD_ROUTE.checkout];

export type MobileThreadFolders =
  /** Checkout threads have folders of their own; Chat and Work share theirs. */
  | { readonly status: "on"; readonly lists: ReadonlyArray<ThreadFolderState> }
  /** The person has not turned groups on there. */
  | { readonly status: "off" }
  /** An Octant that does not share folders with a phone, or a pairing it refuses. */
  | { readonly status: "refused" }
  /** Nothing came back; what was last read still stands. */
  | { readonly status: "unavailable" };

export type MobileThreadFolderChange =
  | { readonly status: "saved"; readonly list: ThreadFolderState }
  | { readonly status: "refused"; readonly message: string }
  | { readonly status: "unavailable"; readonly message: string };

async function refusal(
  response: Response,
): Promise<{ readonly category?: string; readonly message?: string }> {
  try {
    const body: unknown = await response.json();
    if (typeof body !== "object" || body === null) return {};
    const { category, message } = body as Record<string, unknown>;
    return {
      ...(typeof category === "string" ? { category } : {}),
      ...(typeof message === "string" ? { message } : {}),
    };
  } catch {
    return {};
  }
}

/** The person's folders on one computer. A computer with folders off is asked once, not per list. */
export async function readMobileThreadFolders(
  transport: MobileRemoteTransport,
): Promise<MobileThreadFolders> {
  const lists: ThreadFolderState[] = [];
  for (const mode of LISTS) {
    let response: Response;
    try {
      response = await transport.authenticatedFetch({
        method: "GET",
        path: `${PATH}?mode=${mode}`,
      });
    } catch {
      return { status: "unavailable" };
    }
    if (!response.ok) {
      const { category } = await refusal(response);
      if (category === "disabled") return { status: "off" };
      return { status: response.status >= 500 ? "unavailable" : "refused" };
    }
    try {
      lists.push(decodeHostAnswer(ThreadFolderState)(await response.json()));
    } catch {
      return { status: "refused" };
    }
  }
  return { status: "on", lists };
}

/** One change to a computer's folders, answered with that list as it now stands. */
export async function changeMobileThreadFolders(
  transport: MobileRemoteTransport,
  command: ThreadFolderCommand,
): Promise<MobileThreadFolderChange> {
  let body: string;
  try {
    body = JSON.stringify(decodeThreadFolderCommand(command));
  } catch {
    return { status: "refused", message: "Check the folder's name." };
  }
  let response: Response;
  try {
    response = await transport.authenticatedFetch({
      method: "POST",
      path: `${PATH}/commands`,
      contentType: "application/json",
      body,
    });
  } catch {
    return { status: "unavailable", message: "The computer did not answer." };
  }
  if (!response.ok) {
    const { category, message } = await refusal(response);
    if (category === "disabled") {
      return { status: "refused", message: "Groups are off on this computer." };
    }
    if (category === "conflict") {
      return {
        status: "refused",
        message: "The groups changed on another device. Check the list and try again.",
      };
    }
    return category === "not-found"
      ? { status: "refused", message: "That group is no longer there." }
      : {
          status: response.status >= 500 ? "unavailable" : "refused",
          message: message ?? "This computer could not change the groups.",
        };
  }
  try {
    const list = decodeHostAnswer(ThreadFolderState)(await response.json());
    if (list.mode === command.mode) return { status: "saved", list };
  } catch {
    // Answered below, as any answer this phone cannot read.
  }
  return { status: "unavailable", message: "This computer gave an answer this phone cannot read." };
}

/** Turns groups on or off on one computer, for every device that uses it. */
export async function setMobileThreadFoldersOn(
  transport: MobileRemoteTransport,
  threadFoldersEnabled: boolean,
): Promise<boolean> {
  const settings = await changeMobileHostSettings(transport, { threadFoldersEnabled });
  return settings.threadFoldersEnabled;
}
