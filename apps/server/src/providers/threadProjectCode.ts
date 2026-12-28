import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import {
  decodeThreadId,
  type ThreadWithCheckout,
  type Project,
  type ProjectId,
  type ProviderInstance,
  type ProviderInstanceId,
  type ThreadProjectCode,
  type ThreadWithFolderGrant,
  type ThreadId,
} from "@octant/contracts";
import { projectCodeEntries, projectCodeTrust } from "@octant/domain";
import { projectTrustsProvider } from "./providerNativeSetup";

export interface ThreadProjectCodeSources {
  readonly readThreadWithFolderGrant: (threadId: ThreadId) => ThreadWithFolderGrant | undefined;
  readonly readThreadWithCheckout: (threadId: ThreadId) => ThreadWithCheckout | undefined;
  readonly readProject: (projectId: ProjectId) => Project | undefined;
  readonly readProviderInstance: (id: ProviderInstanceId) => ProviderInstance | undefined;
  /** Whether an entry exists at this path; a symbolic link counts without being followed. */
  readonly exists?: (path: string) => Promise<boolean>;
  /** Strict for the thread, read at the call; absent reads Strict. */
  readonly readStrict?: (threadId: string) => boolean;
}

/**
 * Whether a folder or checkout thread's Project holds its key provider's own
 * Project code, and whether the Project trusts that provider for it: outside
 * Strict every Project the person added does, so only a Strict thread whose
 * Project's code the person has not confirmed answers untrusted. Reads
 * only whether each entry the provider's driver treats as Project code exists
 * at the Project root: nothing is opened, parsed, or run, and the answer
 * changes no trust.
 */
export async function readThreadProjectCode(
  sources: ThreadProjectCodeSources,
  input: {
    readonly threadId: string;
    readonly mode: FolderBoundRoute;
  },
): Promise<ThreadProjectCode> {
  const thread =
    input.mode === THREAD_ROUTE.folder
      ? sources.readThreadWithFolderGrant(decodeThreadId(input.threadId))
      : sources.readThreadWithCheckout(decodeThreadId(input.threadId));
  if (thread === undefined) return { status: "none" };
  const project = sources.readProject(thread.projectId);
  if (project === undefined || project.type === THREAD_ROUTE.text) return { status: "none" };
  const instance = sources.readProviderInstance(thread.providerInstanceId);
  if (instance === undefined) return { status: "none" };
  const entries = projectCodeEntries(instance.driverKind);
  if (entries.length === 0) return { status: "none" };
  const exists = sources.exists ?? entryExists;
  const root = project.binding.canonicalRoot;
  const present = await Promise.all(
    entries.map(async (entry) =>
      (await exists(join(root, ...entry.path.split("/")))) ? entry.path : undefined,
    ),
  );
  return projectCodeTrust({
    driverKind: instance.driverKind,
    projectType: project.type,
    trusted: projectTrustsProvider(
      project,
      instance.driverKind,
      sources.readStrict?.(input.threadId) ?? true,
    ),
    present: present.filter((path): path is string => path !== undefined),
  });
}

async function entryExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}
