import { THREAD_COMMAND_PATH, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { type CheckoutSettings, type PermissionMode } from "@octant/contracts";
import { readHostCheckoutSettings, readHostFolderSettings } from "./hostSettings";
import { threadAccessOf, folderThreadAccessOfPermissionMode } from "@octant/domain";
import { failureMessage, type OpenedLocalControlSession } from "./localControl";

export type SettingsCliCommand =
  | {
      readonly action: "access";
      readonly mode: PermissionMode;
      /** The Work default instead of the Code default. */
      readonly work: boolean;
    }
  | {
      /** Whether new threads at Full access keep the sandbox by default. */
      readonly action: "sandbox";
      readonly sandboxed: boolean;
      readonly work: boolean;
    };

const ACCESS_MODES: ReadonlyArray<string> = [
  "ask-first",
  "accept-edits",
  "auto",
  "plan",
  "full-access",
];

function isPermissionMode(value: string): value is PermissionMode {
  return ACCESS_MODES.includes(value);
}

export function resolveSettingsCliCommand(
  positional: readonly string[],
  flags: Readonly<Record<string, string | boolean>>,
): SettingsCliCommand | undefined {
  const [action, mode] = positional;
  if (positional.length !== 2 || mode === undefined) return undefined;
  if (Object.keys(flags).some((flag) => flag !== "work")) return undefined;
  const work = flags.work === true;
  if (action === "sandbox") {
    if (mode !== "on" && mode !== "off") return undefined;
    return { action: "sandbox", sandboxed: mode === "on", work };
  }
  if (action !== "access" || !isPermissionMode(mode)) return undefined;
  return { action: "access", mode, work };
}

export async function runSettingsCliCommand(input: {
  readonly command: SettingsCliCommand;
  readonly session: OpenedLocalControlSession;
  readonly stdout: NodeJS.WritableStream;
  readonly stderr: NodeJS.WritableStream;
}): Promise<number> {
  const { command, session, stdout, stderr } = input;
  if (command.action === "sandbox") return await runSandboxDefault(input, command);
  if (!command.work) {
    const { response, settings } = await readHostCheckoutSettings(session);
    if (settings === undefined) {
      stderr.write(
        `${failureMessage(response, "Settings for general threads are unavailable on this host.")}\n`,
      );
      return 1;
    }
    const access = threadAccessOf(command.mode);
    const executed = await session.send({
      path: THREAD_COMMAND_PATH.checkout,
      method: "POST",
      body: {
        kind: THREAD_COMMAND.checkout.updateSettings,
        expectedVersion: settings.version,
        defaultExecutionPolicy: access.executionPolicy,
        defaultPermissionPersistence: settings.defaultPermissionPersistence,
        defaultAutoApprove: access.autoApprove,
        ...storedEditor(settings),
      },
    });
    if (executed.status !== 200) {
      stderr.write(`${failureMessage(executed, "Octant refused this settings change.")}\n`);
      return 1;
    }
    stdout.write(
      command.mode === "full-access"
        ? "New general threads now start at Full access by default (remembered per Project where one overrides the global default).\n"
        : `New general threads now start at ${command.mode} by default.\n`,
    );
    return 0;
  }
  const { response, settings } = await readHostFolderSettings(session);
  if (settings === undefined) {
    stderr.write(
      `${failureMessage(response, "Settings for folder threads are unavailable on this host.")}\n`,
    );
    return 1;
  }
  const access = folderThreadAccessOfPermissionMode(command.mode);
  const executed = await session.send({
    path: THREAD_COMMAND_PATH.folder,
    method: "POST",
    body: {
      kind: THREAD_COMMAND.folder.updateSettings,
      expectedVersion: settings.version,
      // The host reads a missing default model as "clear it", so the stored
      // one is sent back unchanged.
      ...(settings.defaultProviderInstanceId === undefined || settings.defaultModelId === undefined
        ? {}
        : {
            defaultProviderInstanceId: settings.defaultProviderInstanceId,
            defaultModelId: settings.defaultModelId,
          }),
      defaultAccess: access,
    },
  });
  if (executed.status !== 200) {
    stderr.write(`${failureMessage(executed, "Octant refused this settings change.")}\n`);
    return 1;
  }
  stdout.write(`New folder threads now start at ${command.mode} by default.\n`);
  return 0;
}

/** The host drops the external editor when an update leaves it out. */
function storedEditor({ externalEditor }: CheckoutSettings) {
  return externalEditor === undefined ? {} : { externalEditor };
}

async function runSandboxDefault(
  input: {
    readonly session: OpenedLocalControlSession;
    readonly stdout: NodeJS.WritableStream;
    readonly stderr: NodeJS.WritableStream;
  },
  command: Extract<SettingsCliCommand, { readonly action: "sandbox" }>,
): Promise<number> {
  const { session, stdout, stderr } = input;
  const said = command.sandboxed
    ? `New ${command.work ? "folder" : "general"} threads at Full access now keep the sandbox: no prompts, writes stay in the Project folder, secret files stay closed. Codex and Octant Harness models only; other providers refuse such a thread.\n`
    : `New ${command.work ? "folder" : "general"} threads at Full access now run with no sandbox.\n`;
  if (!command.work) {
    const { response, settings } = await readHostCheckoutSettings(session);
    if (settings === undefined) {
      stderr.write(
        `${failureMessage(response, "Settings for general threads are unavailable on this host.")}\n`,
      );
      return 1;
    }
    const executed = await session.send({
      path: THREAD_COMMAND_PATH.checkout,
      method: "POST",
      body: {
        kind: THREAD_COMMAND.checkout.updateSettings,
        expectedVersion: settings.version,
        defaultExecutionPolicy: settings.defaultExecutionPolicy,
        defaultPermissionPersistence: settings.defaultPermissionPersistence,
        defaultFullAccessSandbox: command.sandboxed,
        ...storedEditor(settings),
      },
    });
    if (executed.status !== 200) {
      stderr.write(`${failureMessage(executed, "Octant refused this settings change.")}\n`);
      return 1;
    }
    stdout.write(said);
    return 0;
  }
  const { settings } = await readHostFolderSettings(session);
  if (settings === undefined) {
    stderr.write("Settings for folder threads are unavailable on this host.\n");
    return 1;
  }
  const executed = await session.send({
    path: THREAD_COMMAND_PATH.folder,
    method: "POST",
    body: {
      kind: THREAD_COMMAND.folder.updateSettings,
      expectedVersion: settings.version,
      ...(settings.defaultProviderInstanceId === undefined || settings.defaultModelId === undefined
        ? {}
        : {
            defaultProviderInstanceId: settings.defaultProviderInstanceId,
            defaultModelId: settings.defaultModelId,
          }),
      defaultAccess: settings.defaultAccess,
      defaultFullAccessSandbox: command.sandboxed,
    },
  });
  if (executed.status !== 200) {
    stderr.write(`${failureMessage(executed, "Octant refused this settings change.")}\n`);
    return 1;
  }
  stdout.write(said);
  return 0;
}
