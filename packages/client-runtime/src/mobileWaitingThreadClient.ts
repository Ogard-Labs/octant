import { THREAD_COMMAND_PATH, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { NewThreadWorkspace, ProviderModelOptionValues } from "@octant/contracts";
import {
  fetchMobileCheckoutProjects,
  openMobileCheckoutThread,
} from "./mobileCheckoutThreadCreateClient";
import { isPendingThreadCreationReply } from "@octant/contracts/thread-responses";
import {
  changeMobileFolderlessProvider,
  createMobileFolderlessThread,
  loadMobileFolderlessThread,
  MobileInboxFailure,
  type MobileRemoteTransport,
} from "./mobileInboxClient";
import { fetchMobileProviderCatalog, normalizeMobileModelOptions } from "./mobileProviderClient";
import {
  createMobileScratchProject,
  createMobileFolderThread,
  fetchMobileFolderProjects,
} from "./mobileFolderThreadClient";

/** What a thread that waits to be made was asked to be, as the person left it. */
export interface MobileWaitingThread {
  readonly mode: ThreadRoute;
  /** Chosen before the first attempt, so every attempt means the same thread. */
  readonly threadId: string;
  readonly providerInstanceId?: string;
  readonly modelId?: string;
  readonly modelOptionValues?: ProviderModelOptionValues;
  readonly projectId?: string;
  /** A folder of the thread's own, made under `projectId` along with it. */
  readonly ownFolder?: true;
  /** Where a thread with a checkout starts; absent follows the Project's habit. */
  readonly workspace?: NewThreadWorkspace;
}

export type MobileWaitingThreadResult =
  /** Use the route returned by the host. An older host may return a folder grant. */
  | { readonly status: "open"; readonly mode: MobileWaitingThread["mode"] }
  | { readonly status: "refused"; readonly message: string }
  | { readonly status: "unreachable" };

const NO_MODEL = "No model is ready on the computer.";
const NO_PROJECT = "That Project is not available on the computer now.";

/**
 * Makes the thread, or finds it already made. The computer takes a thread id
 * once, so asking again after a lost answer never makes a second thread, and
 * nothing here starts a turn: the first message goes through the thread's queue
 * under an id of its own.
 */
export async function openMobileWaitingThread(input: {
  readonly transport: MobileRemoteTransport;
  readonly thread: MobileWaitingThread;
  readonly prompt: string;
}): Promise<MobileWaitingThreadResult> {
  let lost = false;
  let beingMade = false;
  const transport: MobileRemoteTransport = {
    hostId: input.transport.hostId,
    authenticatedFetch: async (request) => {
      try {
        const response = await input.transport.authenticatedFetch(request);
        if (response.status === 409 && request.path === THREAD_COMMAND_PATH.checkout)
          beingMade = await saysBeingMade(response.clone());
        return response;
      } catch (cause) {
        lost = true;
        throw cause;
      }
    },
  };
  const { thread } = input;
  try {
    const found = await threadExists(transport, thread);
    if (found !== undefined) {
      if (found === THREAD_ROUTE.text) await chooseFolderlessModel(transport, thread);
      return { status: "open", mode: found };
    }
    return { status: "open", mode: await makeThread(transport, thread, input.prompt) };
  } catch (cause) {
    // Its worktree can take longer than one request may. The computer then
    // holds the thread's id and has no thread to show yet, so it is asked again.
    if (lost || beingMade) return { status: "unreachable" };
    return {
      status: "refused",
      message:
        cause instanceof MobileInboxFailure
          ? cause.message
          : "The computer could not start this thread.",
    };
  }
}

/** What the computer answers for an id it holds; every other conflict is a refusal. */
async function saysBeingMade(response: Response): Promise<boolean> {
  const body: unknown = await response.json().catch(() => undefined);
  return (
    typeof body === "object" &&
    body !== null &&
    "message" in body &&
    isPendingThreadCreationReply(body.message)
  );
}

async function threadExists(
  transport: MobileRemoteTransport,
  thread: MobileWaitingThread,
): Promise<MobileWaitingThread["mode"] | undefined> {
  const modes =
    thread.ownFolder === true
      ? ([THREAD_ROUTE.checkout, THREAD_ROUTE.folder] as const)
      : [thread.mode];
  for (const mode of modes) {
    const response = await transport.authenticatedFetch({
      method: "GET",
      path: `/api/${mode}/threads/${encodeURIComponent(thread.threadId)}`,
    });
    if (response.ok) return mode;
    if (response.status >= 500)
      throw new MobileInboxFailure("unavailable", "The computer could not read its threads.");
  }
  return undefined;
}

async function makeThread(
  transport: MobileRemoteTransport,
  thread: MobileWaitingThread,
  prompt: string,
): Promise<MobileWaitingThread["mode"]> {
  if (thread.mode === THREAD_ROUTE.text) {
    await createMobileFolderlessThread({
      transport,
      threadId: thread.threadId,
      title: threadTitle(prompt),
    });
    await chooseFolderlessModel(transport, thread);
    return THREAD_ROUTE.text;
  }
  const { projectId } = thread;
  const { modelId, providerInstanceId } = await modelFor(transport, thread);
  if (projectId === undefined) throw new MobileInboxFailure("rejected", NO_PROJECT);
  const options =
    thread.modelOptionValues === undefined ? {} : { modelOptionValues: thread.modelOptionValues };
  const findCheckoutProject = async () =>
    (await fetchMobileCheckoutProjects(transport, undefined, { includeScratch: true })).find(
      (project) => project.projectId === projectId,
    );
  const findFolderProject = async () =>
    (await fetchMobileFolderProjects(transport)).find((project) => project.projectId === projectId);

  let checkoutProject =
    thread.mode === THREAD_ROUTE.checkout || thread.ownFolder === true
      ? await findCheckoutProject()
      : undefined;
  let folderProject =
    checkoutProject === undefined && thread.mode === THREAD_ROUTE.folder
      ? await findFolderProject()
      : undefined;
  if (checkoutProject === undefined && folderProject === undefined && thread.ownFolder === true) {
    const made = await createMobileScratchProject(transport, {
      title: prompt,
      projectId,
      projectType: THREAD_ROUTE.checkout,
    });
    if (made.status === "refused") throw new MobileInboxFailure("rejected", made.message);
    if ("root" in made.project) checkoutProject = made.project;
    else folderProject = made.project;
  }
  if (checkoutProject !== undefined) {
    await openMobileCheckoutThread({
      transport,
      threadId: thread.threadId,
      prompt,
      project: checkoutProject,
      providerInstanceId,
      modelId,
      ...options,
      ...(thread.workspace === undefined ? {} : { workspace: thread.workspace }),
    });
    return THREAD_ROUTE.checkout;
  }
  if (folderProject === undefined) throw new MobileInboxFailure("rejected", NO_PROJECT);
  await createMobileFolderThread({
    transport,
    threadId: thread.threadId,
    projectId,
    title: threadTitle(prompt),
    providerInstanceId,
    modelId,
    bindingRevisionId: folderProject.bindingRevisionId,
    ...options,
  });
  return THREAD_ROUTE.folder;
}

/**
 * The model it was written for. A phone that had not read the computer's models
 * by then names none, and gets the first one, as its New thread page does.
 */
async function modelFor(
  transport: MobileRemoteTransport,
  { modelId, providerInstanceId }: MobileWaitingThread,
): Promise<{ readonly modelId: string; readonly providerInstanceId: string }> {
  if (providerInstanceId !== undefined && modelId !== undefined)
    return { modelId, providerInstanceId };
  const [first] = normalizeMobileModelOptions(await fetchMobileProviderCatalog(transport));
  if (first === undefined) throw new MobileInboxFailure("rejected", NO_MODEL);
  return first;
}

/** A thread without a folder starts on the computer's default model. Set the chosen one before any turn. */
async function chooseFolderlessModel(
  transport: MobileRemoteTransport,
  wanted: MobileWaitingThread,
): Promise<void> {
  const { modelId, providerInstanceId } = wanted;
  if (providerInstanceId === undefined || modelId === undefined) return;
  const { thread, turns } = await loadMobileFolderlessThread(transport, wanted.threadId);
  // Once it has a turn the thread is the person's as it stands on the computer.
  if (turns.length > 0) return;
  if (
    String(thread.providerInstanceId) === providerInstanceId &&
    String(thread.modelId) === modelId &&
    wanted.modelOptionValues === undefined
  )
    return;
  await changeMobileFolderlessProvider({
    transport,
    threadId: wanted.threadId,
    expectedVersion: thread.version,
    providerInstanceId,
    modelId,
    ...(wanted.modelOptionValues === undefined
      ? {}
      : { modelOptionValues: wanted.modelOptionValues }),
  });
}

function threadTitle(prompt: string): string {
  const line = prompt.replace(/\s+/g, " ").trim();
  return line.length <= 72 ? line : `${line.slice(0, 71).trimEnd()}…`;
}
