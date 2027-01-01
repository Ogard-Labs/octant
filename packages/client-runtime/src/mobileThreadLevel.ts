import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import {
  THREAD_COMMAND_PATH,
  serializeThreadCommand,
  THREAD_ROUTE,
  THREAD_COMMAND,
} from "@octant/contracts/thread-protocol";
import {
  decodeHostAnswer,
  ProjectBootstrap,
  type CheckoutSettings,
  type ThreadWithCheckout,
  type PermissionMode,
  type ProjectAccessLimit,
  type ProjectSummary,
  type FolderSettings,
  type ThreadWithFolderGrant,
} from "@octant/contracts";
import {
  levelWithinProjectLimit,
  permissionModeOf,
  permissionModeOfFolderThreadAccess,
  threadAccessOf,
  folderThreadAccessOfPermissionMode,
  folderAccessOfMode,
} from "@octant/domain";
import { fetchMobileCheckoutSettings, fetchMobileFolderSettings } from "./mobileHostSettings";
import type { MobileRemoteTransport } from "./mobileInboxClient";

/**
 * A folder or checkout thread's level, set from a phone the host's own person
 * paired. Such a device sets a level as a local window does (maintainer
 * decision, 2026-11-12), so this sends the commands a window sends and asks
 * for no owner unlock. The host still decides: a session it holds to the
 * catalogue is refused, and the refusal is reported as it is.
 */
export type MobileThreadLevelSubject =
  | {
      readonly mode: typeof THREAD_ROUTE.checkout;
      readonly thread: Pick<
        ThreadWithCheckout,
        "id" | "version" | "executionPolicy" | "permissionPersistence" | "autoApprove"
      >;
    }
  | {
      readonly mode: typeof THREAD_ROUTE.folder;
      readonly thread: Pick<ThreadWithFolderGrant, "id" | "version" | "access">;
    };

/** Said before the first Full access pick, in the words the desktop warning uses. */
export const MOBILE_FULL_ACCESS_WARNING =
  "Agents can change any file and run any command without asking, with no sandbox, and can read protected files such as SSH and cloud keys. Secret values are redacted from what Octant records.";

const CODE_LEVELS: ReadonlyArray<PermissionMode> = [
  "auto",
  "ask-first",
  "accept-edits",
  "plan",
  "full-access",
];

/**
 * The levels a thread can be moved to: every level, in Work as in Code. The
 * host refuses one above its Project's highest and says why.
 */
export function mobileThreadLevelChoices(): ReadonlyArray<PermissionMode> {
  return CODE_LEVELS;
}

/**
 * The levels a Project or the host default can start new threads at: every
 * level the Project allows, in Work as in Code, Plan included.
 */
export function mobileDefaultLevelChoices(
  accessLimit?: ProjectAccessLimit,
): ReadonlyArray<PermissionMode> {
  return CODE_LEVELS.filter((level) => levelWithinProjectLimit(level, accessLimit));
}

export function mobileThreadLevel(subject: MobileThreadLevelSubject): PermissionMode {
  return subject.mode === THREAD_ROUTE.folder
    ? permissionModeOfFolderThreadAccess(subject.thread.access)
    : permissionModeOf({
        executionPolicy: subject.thread.executionPolicy,
        autoApprove: subject.thread.autoApprove,
      });
}

export type MobileThreadLevelChange =
  | { readonly status: "changed" }
  | { readonly status: "refused"; readonly message: string };

const REFUSED: MobileThreadLevelChange = {
  status: "refused",
  message: "The host did not change this thread's access.",
};

/** Sends one change against the version the phone read; a refusal is never retried. */
export async function changeMobileThreadLevel(input: {
  readonly transport: MobileRemoteTransport;
  readonly subject: MobileThreadLevelSubject;
  readonly level: PermissionMode;
}): Promise<MobileThreadLevelChange> {
  const { subject } = input;
  let path: string;
  let command: Record<string, unknown>;
  if (subject.mode === THREAD_ROUTE.folder) {
    const access = folderAccessOfMode(input.level);
    path = THREAD_COMMAND_PATH.folder;
    command = {
      kind: THREAD_COMMAND.folder.changeAccess,
      threadId: subject.thread.id,
      expectedVersion: subject.thread.version,
      access,
    };
  } else {
    const access = threadAccessOf(input.level);
    path = THREAD_COMMAND_PATH.checkout;
    command = {
      kind: THREAD_COMMAND.checkout.changeAccess,
      threadId: subject.thread.id,
      expectedVersion: subject.thread.version,
      executionPolicy: access.executionPolicy,
      permissionPersistence: subject.thread.permissionPersistence,
      autoApprove: access.autoApprove,
    };
  }
  return sendLevelCommand(input.transport, path, command, ["thread-updated"], REFUSED);
}

/** The host's own reason where it gave one, so a Project's limit is named rather than guessed at. */
function hostRefusal(answer: unknown, refused: MobileThreadLevelChange): MobileThreadLevelChange {
  return typeof answer === "object" &&
    answer !== null &&
    "category" in answer &&
    answer.category === "unauthorized" &&
    "message" in answer &&
    typeof answer.message === "string" &&
    answer.message.length > 0
    ? { status: "refused", message: answer.message.slice(0, 300) }
    : refused;
}

async function sendLevelCommand(
  transport: MobileRemoteTransport,
  path: string,
  command: Record<string, unknown>,
  changedKinds: ReadonlyArray<string>,
  refused: MobileThreadLevelChange,
): Promise<MobileThreadLevelChange> {
  try {
    const response = await transport.authenticatedFetch({
      method: "POST",
      path,
      body: serializeThreadCommand(command),
    });
    if (!response.ok) return hostRefusal(await response.json(), refused);
    const answer: unknown = await response.json();
    return typeof answer === "object" &&
      answer !== null &&
      "kind" in answer &&
      typeof answer.kind === "string" &&
      changedKinds.includes(answer.kind)
      ? { status: "changed" }
      : refused;
  } catch {
    return refused;
  }
}

/** A folder or checkout Project as the host lists it; a memory Project has no level. */
export type MobileLevelProject = Extract<ProjectSummary, { readonly type: FolderBoundRoute }>;

/** The Project's own level for new threads; absent while it follows the default. */
export function mobileProjectLevel(project: MobileLevelProject): PermissionMode | undefined {
  return project.defaultPermissionMode;
}

const PROJECT_REFUSED: MobileThreadLevelChange = {
  status: "refused",
  message: "The host did not change this Project's access.",
};

/**
 * Sets the level a Project's new threads start at; no level returns the
 * Project to the default. The Project's sandbox choice at Full access is sent
 * back as it was read, since the command returns an unmentioned choice to
 * Settings.
 */
export async function changeMobileProjectLevel(input: {
  readonly transport: MobileRemoteTransport;
  readonly project: MobileLevelProject;
  readonly level: PermissionMode | undefined;
}): Promise<MobileThreadLevelChange> {
  const { project, level } = input;
  return sendLevelCommand(
    input.transport,
    "/api/projects/commands",
    {
      kind:
        project.type === THREAD_ROUTE.folder
          ? "change-work-project-permission-mode"
          : "change-code-project-permission-mode",
      projectId: project.id,
      expectedVersion: project.version,
      ...(level === undefined ? {} : { permissionMode: level }),
      ...(project.defaultFullAccessSandbox === undefined
        ? {}
        : { fullAccessSandbox: project.defaultFullAccessSandbox }),
      // The command returns an unmentioned Strict choice to Settings, so a
      // level change keeps the Project's own.
      ...(project.defaultStrict === undefined ? {} : { strict: project.defaultStrict }),
    },
    ["code-project-access-changed", "work-project-permission-mode-changed"],
    PROJECT_REFUSED,
  );
}

/** The host's settings that hold the level new threads start at. */
export type MobileDefaultLevelSubject =
  | { readonly mode: typeof THREAD_ROUTE.checkout; readonly settings: CheckoutSettings }
  | { readonly mode: typeof THREAD_ROUTE.folder; readonly settings: FolderSettings };

export function mobileDefaultLevel(subject: MobileDefaultLevelSubject): PermissionMode {
  return subject.mode === THREAD_ROUTE.folder
    ? permissionModeOfFolderThreadAccess(subject.settings.defaultAccess)
    : permissionModeOf({
        executionPolicy: subject.settings.defaultExecutionPolicy,
        autoApprove: subject.settings.defaultAutoApprove,
      });
}

const DEFAULT_REFUSED: MobileThreadLevelChange = {
  status: "refused",
  message: "The host did not change the default access.",
};

/** Sets the level new threads start at on this host, against the settings version read. */
export async function changeMobileDefaultLevel(input: {
  readonly transport: MobileRemoteTransport;
  readonly subject: MobileDefaultLevelSubject;
  readonly level: PermissionMode;
}): Promise<MobileThreadLevelChange> {
  const { subject } = input;
  if (subject.mode === THREAD_ROUTE.folder) {
    const defaultAccess = folderThreadAccessOfPermissionMode(input.level);
    const { settings } = subject;
    return sendLevelCommand(
      input.transport,
      THREAD_COMMAND_PATH.folder,
      {
        kind: THREAD_COMMAND.folder.updateSettings,
        expectedVersion: settings.version,
        // The command replaces the default model too, so the one read is sent back.
        ...(settings.defaultProviderInstanceId === undefined ||
        settings.defaultModelId === undefined
          ? {}
          : {
              defaultProviderInstanceId: settings.defaultProviderInstanceId,
              defaultModelId: settings.defaultModelId,
            }),
        defaultAccess,
      },
      ["settings-updated"],
      DEFAULT_REFUSED,
    );
  }
  const access = threadAccessOf(input.level);
  return sendLevelCommand(
    input.transport,
    THREAD_COMMAND_PATH.checkout,
    {
      kind: THREAD_COMMAND.checkout.updateSettings,
      expectedVersion: subject.settings.version,
      defaultExecutionPolicy: access.executionPolicy,
      defaultPermissionPersistence: subject.settings.defaultPermissionPersistence,
      defaultAutoApprove: access.autoApprove,
      // The host drops the editor when an update leaves it out.
      ...(subject.settings.externalEditor === undefined
        ? {}
        : { externalEditor: subject.settings.externalEditor }),
    },
    ["settings-updated"],
    DEFAULT_REFUSED,
  );
}

/** What the phone shows beside a thread's own level: its Project and the host default. */
export interface MobileDefaultLevels {
  /** Absent when the host no longer lists the thread's Project. */
  readonly project: MobileLevelProject | undefined;
  /** Absent when an older host does not report its Work settings. */
  readonly defaults: MobileDefaultLevelSubject | undefined;
}

/** Reads the thread's Project and the mode's settings from the host; undefined when it refuses. */
export async function loadMobileDefaultLevels(input: {
  readonly transport: MobileRemoteTransport;
  readonly mode: FolderBoundRoute;
  readonly projectId: string;
}): Promise<MobileDefaultLevels | undefined> {
  try {
    const [projects, settings] = await Promise.all([
      input.transport.authenticatedFetch({ method: "GET", path: "/api/projects/bootstrap" }),
      input.mode === THREAD_ROUTE.folder
        ? fetchMobileFolderSettings(input.transport).then((read) => ({
            response: read.response,
            subject: (body: unknown): MobileDefaultLevelSubject | undefined => {
              const work = read.decode(body);
              return work === undefined ? undefined : { mode: THREAD_ROUTE.folder, settings: work };
            },
          }))
        : fetchMobileCheckoutSettings(input.transport).then((read) => ({
            response: read.response,
            subject: (body: unknown): MobileDefaultLevelSubject | undefined => ({
              mode: THREAD_ROUTE.checkout,
              settings: read.decode(body),
            }),
          })),
    ]);
    if (!projects.ok || !settings.response.ok) return undefined;
    const project = decodeHostAnswer(ProjectBootstrap)(await projects.json()).active.find(
      (entry): entry is MobileLevelProject =>
        String(entry.id) === input.projectId && entry.type === input.mode,
    );
    return { project, defaults: settings.subject(await settings.response.json()) };
  } catch {
    return undefined;
  }
}
