import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type {
  Project,
  ProjectId,
  ProviderExecutionPolicy,
  ProviderInstance,
  ProviderInstanceId,
  ProviderNativeSetup,
  FolderThreadAccess,
} from "@octant/contracts";
import {
  accountRunsAsItself,
  appToolThreadLevel,
  resolveProviderNativeSetup,
  type AppToolThreadLevel,
} from "@octant/domain";

export interface ProviderNativeSetupSources {
  readonly readProviderInstance: (id: ProviderInstanceId) => ProviderInstance | undefined;
  readonly readProject: (id: ProjectId) => Project | undefined;
  /** The thread's own choice, or undefined when it inherits. */
  readonly readThreadNativeSetup?: (threadId: string) => "on" | "off" | undefined;
  /** Strict for the thread, read as the session starts; absent reads Strict. */
  readonly readDraftStrict?: () => boolean;
  readonly readStrict?: (threadId: string) => boolean;
}

/** Whether the person listed this provider under the Project's Trusted providers. */
export function projectListsProvider(
  project: Exclude<Project, { readonly type: typeof THREAD_ROUTE.text }>,
  driverKind: ProviderInstance["driverKind"],
): boolean {
  return (project.nativeProviders ?? []).some((kind) => kind === driverKind);
}

/**
 * Whether a folder or checkout Project trusts a provider to load the Project's own
 * code. Adding the Project in Octant is the person's trust decision for every
 * agent on its threads (maintainer decision, 2026-11-18), so outside Strict
 * every Project does. Strict restores Octant's limit: the Project's code
 * that can run (settings, hooks, MCP servers, plugins) loads only once the
 * person confirmed it for the Project, which lists the provider under
 * Trusted providers. Instruction files are not Project code and load either
 * way.
 */
export function projectTrustsProvider(
  project: Exclude<Project, { readonly type: typeof THREAD_ROUTE.text }>,
  driverKind: ProviderInstance["driverKind"],
  strict: boolean,
): boolean {
  return !strict || projectListsProvider(project, driverKind);
}

export interface SessionNativeSetupInput {
  readonly providerInstanceId: ProviderInstanceId;
  /** The thread's folder or checkout Project; absent for a text thread, whose Project has no folder. */
  readonly projectId?: ProjectId;
  /** The text, folder or checkout thread the session serves; its own choice outranks the account's. */
  readonly threadId?: string;
  readonly mode: ThreadRoute;
  readonly executionPolicy: ProviderExecutionPolicy;
}

/** The optional field a session start or resume carries, absent when nothing is on. */
export function nativeSetupOption(setup: ProviderNativeSetup | undefined): {
  readonly nativeSetup?: ProviderNativeSetup;
} {
  return setup === undefined ? {} : { nativeSetup: setup };
}

/**
 * What a session of this thread may load of the provider's own setup, read
 * from the journal when the session starts or resumes: the account's switch,
 * the Project's Trusted providers, both set only by a person at a window on
 * this host, and, outside Strict, the Project the person added.
 * Nothing a thread, an agent, or a remote client sends reaches any of them.
 */
export function sessionNativeSetup(
  sources: ProviderNativeSetupSources,
  input: SessionNativeSetupInput,
): ProviderNativeSetup | undefined {
  const instance = sources.readProviderInstance(input.providerInstanceId);
  if (instance === undefined) return undefined;
  const project =
    input.mode === THREAD_ROUTE.text || input.projectId === undefined
      ? undefined
      : sources.readProject(input.projectId);
  const folderProject =
    project !== undefined && project.type !== THREAD_ROUTE.text ? project : undefined;
  const strict =
    input.threadId === undefined
      ? (sources.readDraftStrict?.() ?? true)
      : (sources.readStrict?.(input.threadId) ?? true);
  const threadChoice =
    input.threadId === undefined ? undefined : sources.readThreadNativeSetup?.(input.threadId);
  return resolveProviderNativeSetup({
    driverKind: instance.driverKind,
    mode: input.mode,
    executionPolicy: input.executionPolicy,
    accountAllows: "nativeSetup" in instance ? accountRunsAsItself(instance) : true,
    projectTrusts:
      folderProject !== undefined && projectListsProvider(folderProject, instance.driverKind),
    projectAddedTrusts: folderProject !== undefined && !strict,
    ...(threadChoice === undefined ? {} : { threadChoice }),
  });
}

/**
 * Whether this thread's launch loads its Project's own provider configuration
 * (`projectCode: true`), read from the exact same sources a session start uses.
 */
export function sessionProjectCodeTrusted(
  sources: ProviderNativeSetupSources,
  input: SessionNativeSetupInput,
): boolean {
  return sessionNativeSetup(sources, input)?.projectCode === true;
}

/**
 * Resolves a folder or checkout thread's app-managed tool level, including whether
 * its launch loads a trusted Project's own provider configuration (`projectCode`).
 */
export function appToolLevelForThread(
  sources: ProviderNativeSetupSources,
  thread:
    | {
        readonly id: unknown;
        readonly projectId: ProjectId;
        readonly providerInstanceId: ProviderInstanceId;
        readonly executionPolicy: ProviderExecutionPolicy;
        readonly fullAccessSandbox?: boolean | undefined;
      }
    | {
        readonly id: unknown;
        readonly projectId: ProjectId;
        readonly providerInstanceId: ProviderInstanceId;
        readonly access: FolderThreadAccess;
        readonly fullAccessSandbox?: boolean | undefined;
      },
  strict: boolean,
): AppToolThreadLevel {
  const mode = "executionPolicy" in thread ? THREAD_ROUTE.checkout : THREAD_ROUTE.folder;
  const base = appToolThreadLevel(thread, strict);
  const projectCodeTrusted = sessionProjectCodeTrusted(
    { ...sources, readStrict: () => strict },
    {
      providerInstanceId: thread.providerInstanceId,
      projectId: thread.projectId,
      threadId: String(thread.id),
      mode,
      executionPolicy: base.executionPolicy,
    },
  );
  return appToolThreadLevel(thread, strict, projectCodeTrusted);
}
