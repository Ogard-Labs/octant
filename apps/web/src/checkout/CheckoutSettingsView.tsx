import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ProviderRegistrySnapshot } from "@octant/contracts";
import { buildModelPickerGroups } from "@octant/domain";
import { ComposerModelPicker } from "../providers/ComposerModelPicker";
import {
  StrictPreferenceControl,
  strictPreferenceValue,
} from "../settings/StrictPreferenceControl";
import type {
  CodeDiffLayout,
  CheckoutSettings,
  CodeWorktreeSettings,
  WindowsTerminalShell,
} from "@octant/contracts/checkout-threads";
import type { AutoReviewer, ShieldModelChoice } from "@octant/contracts/shield";
import { Schema } from "effect";
import {
  DEFAULT_COORDINATOR_OPEN_WORKER_LIMIT,
  MAX_COORDINATOR_OPEN_WORKER_LIMIT,
  CoordinatorOpenWorkerLimit,
  type CodeToolchainInventory,
  type CodeToolchainSettings,
  type CoordinatorStartingByProject,
  type CoordinatorStartingChoice,
  type CoordinatorWorkerListing,
  type CoordinatorWorkerListingByProject,
  type PermissionMode,
  type ProjectId,
  type SettingsDeepLink,
  type SettingsSettingId,
} from "@octant/contracts";
import { permissionModeOf, threadAccessOf } from "@octant/domain/guardrail-policy";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { useHostPlatform } from "../platform";
import { SettingRow, SettingsSection } from "../settings/primitives";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { ChooseBuilderFirst } from "./ChooseBuilderFirst";
import { FULL_ACCESS_REDACTION, useFullAccessWarning } from "./FullAccessWarning";
import { PERMISSION_MODE_OPTIONS } from "./PermissionModePicker";
import { WORKERS_UNLISTED } from "./coordinatorWorkerListing";
import { CodeToolchainsSettings } from "./CodeToolchainsSettings";
import { TerminalSettings } from "./TerminalSettings";

export interface CheckoutSettingsUpdate {
  readonly defaultModel?: CheckoutSettings["defaultModel"] | null;
  readonly defaultExecutionPolicy: CheckoutSettings["defaultExecutionPolicy"];
  readonly defaultPermissionPersistence: CheckoutSettings["defaultPermissionPersistence"];
  readonly defaultAutoApprove?: boolean;
  /** Absent keeps the stored choice. */
  readonly defaultFullAccessSandbox?: boolean;
  readonly defaultStrict?: boolean;
  readonly autoReviewer?: AutoReviewer;
  /** Null returns Octant Shield to each thread's own provider. */
  readonly shieldModel?: ShieldModelChoice | null;
  readonly externalEditor?: NonNullable<CheckoutSettings["externalEditor"]>;
  readonly requireGitRepository?: boolean;
  readonly defaultDiffLayout?: CodeDiffLayout;
  readonly bundledLanguageServer?: boolean;
  readonly codeToolchains?: CodeToolchainSettings;
  /** Absent keeps the stored choice. */
  readonly androidEmulatorSnapshotBoot?: boolean;
  /** Absent keeps the stored choice. */
  readonly coordinatorStarting?: CoordinatorStartingChoice;
  /** Absent keeps the stored overrides; a present map replaces them. */
  readonly coordinatorStartingByProject?: CoordinatorStartingByProject;
  /** Absent keeps the stored choice. */
  readonly coordinatorAutoReview?: boolean;
  /** Absent keeps the stored overrides; a present map replaces them. */
  readonly coordinatorAutoReviewByProject?: Readonly<Record<string, boolean>>;
  /** Absent keeps the stored choice. */
  readonly coordinatorWorkerListing?: CoordinatorWorkerListing;
  /** Absent keeps the stored overrides; a present map replaces them. */
  readonly coordinatorWorkerListingByProject?: CoordinatorWorkerListingByProject;
  /** Absent keeps the stored limit. */
  readonly coordinatorOpenWorkerLimit?: CoordinatorOpenWorkerLimit;
  /** Absent keeps the stored choice. */
  readonly restartContinuation?: boolean;
  /** Absent keeps the stored choice; a present value replaces it. */
  readonly worktrees?: CodeWorktreeSettings;
  /** Local window only. Omitting the list preserves every Project's choice. */
  readonly cloneEnvFilesProjectIds?: ReadonlyArray<ProjectId>;
  /** Absent keeps the stored choice. */
  readonly windowsTerminalShell?: WindowsTerminalShell;
}

/** Settings › Orchestration › Coordinators › Starting workers (docs/design/coordinator-threads.md). */
export const COORDINATOR_STARTING_OPTIONS: ReadonlyArray<{
  readonly id: CoordinatorStartingChoice;
  readonly label: string;
}> = [
  { id: "start-without-asking", label: "Start without asking" },
  { id: "propose-for-approval", label: "Propose for approval" },
];

/** Settings › Editor & terminal › Terminal shell, offered on a Windows host only. */
export const WINDOWS_TERMINAL_SHELL_OPTIONS: ReadonlyArray<{
  readonly id: WindowsTerminalShell;
  readonly label: string;
}> = [
  { id: "powershell", label: "Windows PowerShell" },
  { id: "pwsh", label: "PowerShell 7" },
  { id: "cmd", label: "Command Prompt" },
];

const isOpenWorkerLimit = Schema.is(CoordinatorOpenWorkerLimit);

function sameWorkerListing(a: CoordinatorWorkerListing, b: CoordinatorWorkerListing): boolean {
  return a.sidebar === b.sidebar && a.board === b.board;
}

/**
 * The two Show workers checkboxes, shared by Settings and a Project's
 * overview so both say the same words (docs/design/workspace.md#coordinators).
 */
export function CoordinatorWorkerListingChecks(props: {
  readonly label: string;
  readonly value: CoordinatorWorkerListing;
  readonly disabled: boolean;
  readonly onChange: (next: CoordinatorWorkerListing) => void;
}) {
  return (
    <div aria-label={props.label} className="coordinator-worker-listing" role="group">
      <label className="coordinator-worker-listing__choice">
        <OctantCheckbox
          checked={props.value.sidebar}
          disabled={props.disabled}
          onChange={(event) =>
            props.onChange({ ...props.value, sidebar: event.currentTarget.checked })
          }
        />
        <span>In the sidebar</span>
      </label>
      <label className="coordinator-worker-listing__choice">
        <OctantCheckbox
          checked={props.value.board}
          disabled={props.disabled}
          onChange={(event) =>
            props.onChange({ ...props.value, board: event.currentTarget.checked })
          }
        />
        <span>On the board</span>
      </label>
    </div>
  );
}

/** The four places workers can show besides their coordinator's thread, as one choice. */
const WORKER_LISTING_OPTIONS: ReadonlyArray<{
  readonly id: string;
  readonly label: string;
  readonly value: CoordinatorWorkerListing;
}> = [
  { id: "nowhere", label: "Nowhere else", value: { sidebar: false, board: false } },
  { id: "sidebar", label: "In the sidebar", value: { sidebar: true, board: false } },
  { id: "board", label: "On the board", value: { sidebar: false, board: true } },
  { id: "both", label: "Sidebar and board", value: { sidebar: true, board: true } },
];

/**
 * Show workers on the Settings page: one select among the page's selects. Two
 * bare checkboxes were the only inline pair on the page, their words a size
 * larger than every other control's.
 */
function CoordinatorWorkerListingSelect(props: {
  readonly label: string;
  readonly value: CoordinatorWorkerListing;
  readonly onChange: (next: CoordinatorWorkerListing) => void;
}) {
  const current =
    WORKER_LISTING_OPTIONS.find((option) => sameWorkerListing(option.value, props.value)) ??
    WORKER_LISTING_OPTIONS[0];
  return (
    <OctantSelectField
      aria-label={props.label}
      className="settings-view__select window-no-drag"
      onValueChange={(id) => {
        const option = WORKER_LISTING_OPTIONS.find((candidate) => candidate.id === id);
        if (option !== undefined) props.onChange(option.value);
      }}
      options={WORKER_LISTING_OPTIONS}
      value={current?.id ?? "nowhere"}
    />
  );
}

const OPEN_WORKER_LIMIT_OPTIONS = Array.from(
  { length: MAX_COORDINATOR_OPEN_WORKER_LIMIT },
  (_, index) => ({ id: String(index + 1), label: String(index + 1) }),
);

interface CheckoutSettingsDraft {
  readonly permissionMode: PermissionMode;
  readonly requireGitRepository: boolean;
  readonly defaultDiffLayout: CodeDiffLayout;
  readonly executable: string;
  readonly argumentsText: string;
}

export interface CheckoutSettingsViewProps {
  /**
   * The page that draws these: general threads' own settings are kept as one
   * document on the host, and each page shows its part of it. Threads has how
   * a new thread starts, Orchestration how a coordinator works beside the
   * roles its workers use, Editor & terminal where files open, and Computer
   * use the emulators.
   */
  readonly part: "threads" | "coordinators" | "editor" | "devices";
  /** Rows the page adds to the Coordinators group; no other part reads them. */
  readonly children?: ReactNode;
  readonly providerSnapshot?: ProviderRegistrySnapshot | undefined;
  readonly focusedSetting?: SettingsSettingId | undefined;
  /** Opens Providers & Models, for a model row when no provider is ready. */
  readonly onOpenProviders?: (() => void) | undefined;
  readonly onUpdate: (input: CheckoutSettingsUpdate) => Promise<boolean>;
  /** Read-only host toolchain inventory for Settings › Editor & terminal. */
  readonly readCodeToolchains?:
    | ((signal?: AbortSignal) => Promise<CodeToolchainInventory>)
    | undefined;
  readonly settings: CheckoutSettings;
  /** Opens another setting; absent leaves the Coordinators card without its links. */
  readonly onOpenSettings?: ((link: SettingsDeepLink) => void) | undefined;
}

const AUTO_REVIEWER_OPTIONS: ReadonlyArray<{ readonly id: AutoReviewer; readonly label: string }> =
  [
    { id: "provider", label: "Provider's own" },
    { id: "octant-shield", label: "Octant Shield" },
  ];

const COORDINATORS_NOTE =
  "A coordinator splits a Project's work into worker threads, starts them, and brings their questions back to you.";

/** The section holding the control a change came from. */
type CheckoutSettingsSectionId =
  | "access"
  | "thread-defaults"
  | "coordinators"
  | "editor"
  | "devices"
  | "terminal"
  | "external-editor";

/**
 * Why the last change was not kept. A refusal is said in the section whose
 * control made the change: one message under External editor answered a
 * Language services switch two sections up, out of sight (observed in
 * rendered QA). An unfinished external editor field is said at that field,
 * whichever control sent the change, because that is what needs fixing. A
 * later change replaces it wherever it is.
 */
interface CheckoutSettingsFeedback {
  readonly section: CheckoutSettingsSectionId;
  readonly message: string;
}

const MODE_OPTIONS = PERMISSION_MODE_OPTIONS.map((option) => ({
  id: option.id,
  label: option.label,
}));

/** What the chosen level does, said in the row itself. */
const DEFAULT_ACCESS_NOTES: Readonly<Record<PermissionMode, string>> = {
  auto: "A reviewer approves actions for you, and you decide when it cannot.",
  "ask-first": "You approve each command and file change.",
  "accept-edits": "Agents change files in the thread's folder, and may ask you before a command.",
  plan: "Agents only read and propose a plan, and change nothing until you approve it.",
  "full-access": "Agents change any file and run any command without asking, with no sandbox.",
};
/** Strict, or the earlier choice that kept Full access's sandbox, keeps one. */
const FULL_ACCESS_UNDER_STRICT_NOTE =
  "Agents change files and run commands without asking, inside a sandbox.";
const AUTO_ACCESS_MORE =
  "Auto is recommended. Where no reviewer can run, a thread on Auto asks you, as Ask first does. Auto reviewer, below, chooses who reviews.";
/** With Strict off the provider holds the level itself, so its own rules can decide what asks. */
const DEFAULT_ACCESS_MORE: Readonly<Record<Exclude<PermissionMode, "full-access">, string>> = {
  auto: AUTO_ACCESS_MORE,
  "ask-first": `With Strict off, the provider's own rules can let some actions run without asking. ${AUTO_ACCESS_MORE}`,
  "accept-edits": `With Strict on, agents ask you before a command, unless it is known only to read. With Strict off, the provider's own rules can decide which commands ask: Codex runs them in its own sandbox, and asks when one has to leave it. ${AUTO_ACCESS_MORE}`,
  plan: AUTO_ACCESS_MORE,
};

function permissionModeOfSettings(settings: CheckoutSettings): PermissionMode {
  return permissionModeOf({
    executionPolicy: settings.defaultExecutionPolicy,
    autoApprove: settings.defaultAutoApprove,
  });
}

export function CheckoutSettingsView(props: CheckoutSettingsViewProps) {
  const [modelBusy, setModelBusy] = useState(false);
  const modelGroups = useMemo(
    () =>
      buildModelPickerGroups({
        instances: props.providerSnapshot?.instances ?? [],
        observedByInstance: new Map(
          (props.providerSnapshot?.observedStates ?? []).map(
            (state) => [state.instanceId, state] as const,
          ),
        ),
        mode: THREAD_ROUTE.checkout,
        currentSelection: props.settings.defaultModel,
      }),
    [props.providerSnapshot, props.settings.defaultModel],
  );
  const [permissionMode, setPermissionMode] = useState(permissionModeOfSettings(props.settings));
  const [strictPreference, setStrictPreference] = useState(strictPreferenceValue(props.settings));
  const [autoReviewer, setAutoReviewer] = useState<AutoReviewer>(
    props.settings.autoReviewer ?? "provider",
  );
  const fullAccessWarning = useFullAccessWarning("machine");
  const [requireGitRepository, setRequireGitRepository] = useState(
    props.settings.requireGitRepository,
  );
  const [defaultDiffLayout, setDefaultDiffLayout] = useState(
    props.settings.defaultDiffLayout ?? "unified",
  );
  const [bundledLanguageServer, setBundledLanguageServer] = useState(
    props.settings.bundledLanguageServer !== false,
  );
  const [androidSnapshotBoot, setAndroidSnapshotBoot] = useState(
    props.settings.androidEmulatorSnapshotBoot === true,
  );
  const [restartContinuation, setRestartContinuation] = useState(
    props.settings.restartContinuation !== false,
  );
  const [executable, setExecutable] = useState(props.settings.externalEditor?.executable ?? "");
  const [argumentsText, setArgumentsText] = useState(
    props.settings.externalEditor?.arguments.join("\n") ?? "",
  );
  const [coordinatorStarting, setCoordinatorStarting] = useState<CoordinatorStartingChoice>(
    props.settings.coordinatorStarting ?? "start-without-asking",
  );
  const [coordinatorAutoReview, setCoordinatorAutoReview] = useState(
    props.settings.coordinatorAutoReview === true,
  );
  const [workerListing, setWorkerListing] = useState<CoordinatorWorkerListing>(
    props.settings.coordinatorWorkerListing ?? WORKERS_UNLISTED,
  );
  const [openWorkerLimit, setOpenWorkerLimit] = useState<number>(
    props.settings.coordinatorOpenWorkerLimit ?? DEFAULT_COORDINATOR_OPEN_WORKER_LIMIT,
  );
  const hostPlatform = useHostPlatform();
  const [windowsShell, setWindowsShell] = useState<WindowsTerminalShell>(
    props.settings.windowsTerminalShell ?? "powershell",
  );
  const [previousSettings, setPreviousSettings] = useState(props.settings);
  if (previousSettings !== props.settings) {
    setPreviousSettings(props.settings);
    setWindowsShell((current) =>
      current === (previousSettings.windowsTerminalShell ?? "powershell")
        ? (props.settings.windowsTerminalShell ?? "powershell")
        : current,
    );
    setCoordinatorStarting((current) =>
      current === (previousSettings.coordinatorStarting ?? "start-without-asking")
        ? (props.settings.coordinatorStarting ?? "start-without-asking")
        : current,
    );
    setCoordinatorAutoReview((current) =>
      current === (previousSettings.coordinatorAutoReview === true)
        ? props.settings.coordinatorAutoReview === true
        : current,
    );
    setWorkerListing((current) =>
      sameWorkerListing(current, previousSettings.coordinatorWorkerListing ?? WORKERS_UNLISTED)
        ? (props.settings.coordinatorWorkerListing ?? WORKERS_UNLISTED)
        : current,
    );
    setOpenWorkerLimit((current) =>
      current ===
      (previousSettings.coordinatorOpenWorkerLimit ?? DEFAULT_COORDINATOR_OPEN_WORKER_LIMIT)
        ? (props.settings.coordinatorOpenWorkerLimit ?? DEFAULT_COORDINATOR_OPEN_WORKER_LIMIT)
        : current,
    );
    setPermissionMode((current) =>
      current === permissionModeOfSettings(previousSettings)
        ? permissionModeOfSettings(props.settings)
        : current,
    );
    setRequireGitRepository((current) =>
      current === previousSettings.requireGitRepository
        ? props.settings.requireGitRepository
        : current,
    );
    setDefaultDiffLayout((current) =>
      current === (previousSettings.defaultDiffLayout ?? "unified")
        ? (props.settings.defaultDiffLayout ?? "unified")
        : current,
    );
    setBundledLanguageServer((current) =>
      current === (previousSettings.bundledLanguageServer !== false)
        ? props.settings.bundledLanguageServer !== false
        : current,
    );
    setAndroidSnapshotBoot((current) =>
      current === (previousSettings.androidEmulatorSnapshotBoot === true)
        ? props.settings.androidEmulatorSnapshotBoot === true
        : current,
    );
    setRestartContinuation((current) =>
      current === (previousSettings.restartContinuation !== false)
        ? props.settings.restartContinuation !== false
        : current,
    );
    setStrictPreference((current) =>
      current === strictPreferenceValue(previousSettings)
        ? strictPreferenceValue(props.settings)
        : current,
    );
    setExecutable((current) =>
      current === (previousSettings.externalEditor?.executable ?? "")
        ? (props.settings.externalEditor?.executable ?? "")
        : current,
    );
    setArgumentsText((current) =>
      current === (previousSettings.externalEditor?.arguments.join("\n") ?? "")
        ? (props.settings.externalEditor?.arguments.join("\n") ?? "")
        : current,
    );
  }
  const [feedback, setFeedback] = useState<CheckoutSettingsFeedback>();
  // A save can resolve after later renders: when the host refuses a change as
  // stale, its reloaded settings arrive first, so a refused pick returns to
  // what the host holds now, not what it held when the pick was made.
  const hostSettings = useRef(props.settings);
  hostSettings.current = props.settings;

  /**
   * A switch or pick that was not saved goes back to what the host kept: left
   * as chosen, the Language services switch read off while the host still ran
   * the server, and no later change carried it. Typed text stays so the person
   * can correct it.
   */
  function restoreUnsavedPicks(
    change: Partial<CheckoutSettingsDraft> & {
      readonly defaultModel?: CheckoutSettings["defaultModel"] | null;
      readonly bundledLanguageServer?: boolean;
      readonly codeToolchains?: CodeToolchainSettings;
      readonly androidEmulatorSnapshotBoot?: boolean;
      readonly restartContinuation?: boolean;
      readonly autoReviewer?: AutoReviewer;
      readonly strictPreference?: boolean;
      readonly coordinatorStarting?: CoordinatorStartingChoice;
      readonly coordinatorAutoReview?: boolean;
      readonly coordinatorWorkerListing?: CoordinatorWorkerListing;
      readonly coordinatorOpenWorkerLimit?: CoordinatorOpenWorkerLimit;
      readonly windowsTerminalShell?: WindowsTerminalShell;
    },
  ) {
    const host = hostSettings.current;
    if (change.coordinatorStarting !== undefined) {
      setCoordinatorStarting(host.coordinatorStarting ?? "start-without-asking");
    }
    if (change.coordinatorAutoReview !== undefined) {
      setCoordinatorAutoReview(host.coordinatorAutoReview === true);
    }
    if (change.coordinatorWorkerListing !== undefined) {
      setWorkerListing(host.coordinatorWorkerListing ?? WORKERS_UNLISTED);
    }
    if (change.coordinatorOpenWorkerLimit !== undefined) {
      setOpenWorkerLimit(host.coordinatorOpenWorkerLimit ?? DEFAULT_COORDINATOR_OPEN_WORKER_LIMIT);
    }
    if (change.strictPreference !== undefined) {
      setStrictPreference(strictPreferenceValue(host));
    }
    if (change.autoReviewer !== undefined) {
      setAutoReviewer(host.autoReviewer ?? "provider");
    }
    if (change.permissionMode !== undefined) {
      setPermissionMode(permissionModeOfSettings(host));
    }
    if (change.requireGitRepository !== undefined) {
      setRequireGitRepository(host.requireGitRepository);
    }
    if (change.defaultDiffLayout !== undefined) {
      setDefaultDiffLayout(host.defaultDiffLayout ?? "unified");
    }
    if (change.bundledLanguageServer !== undefined) {
      setBundledLanguageServer(host.bundledLanguageServer !== false);
    }
    if (change.androidEmulatorSnapshotBoot !== undefined) {
      setAndroidSnapshotBoot(host.androidEmulatorSnapshotBoot === true);
    }
    if (change.restartContinuation !== undefined) {
      setRestartContinuation(host.restartContinuation !== false);
    }
    if (change.windowsTerminalShell !== undefined) {
      setWindowsShell(host.windowsTerminalShell ?? "powershell");
    }
  }

  /**
   * Every page in Settings keeps what you change; a Save button here meant a
   * choice could look made and not be. A pick commits as it is made, and free
   * text commits when it is finished, because a path is not valid halfway
   * through typing it.
   */
  async function commit(
    section: CheckoutSettingsSectionId,
    change: Partial<CheckoutSettingsDraft> & {
      readonly defaultModel?: CheckoutSettings["defaultModel"] | null;
      readonly bundledLanguageServer?: boolean;
      readonly codeToolchains?: CodeToolchainSettings;
      readonly androidEmulatorSnapshotBoot?: boolean;
      readonly restartContinuation?: boolean;
      readonly autoReviewer?: AutoReviewer;
      readonly strictPreference?: boolean;
      readonly coordinatorStarting?: CoordinatorStartingChoice;
      readonly coordinatorAutoReview?: boolean;
      readonly coordinatorWorkerListing?: CoordinatorWorkerListing;
      readonly coordinatorOpenWorkerLimit?: CoordinatorOpenWorkerLimit;
      readonly windowsTerminalShell?: WindowsTerminalShell;
    },
  ) {
    const draft: CheckoutSettingsDraft = {
      permissionMode,
      requireGitRepository,
      defaultDiffLayout,
      executable,
      argumentsText,
      ...change,
    };
    const arguments_ = draft.argumentsText
      .split("\n")
      .map((argument) => argument.trim())
      .filter((argument) => argument.length > 0);
    const trimmedExecutable = draft.executable.trim();
    if (trimmedExecutable !== "" && !trimmedExecutable.startsWith("/")) {
      restoreUnsavedPicks(change);
      setFeedback({
        section: "external-editor",
        message: "Enter the full path of the external editor, starting with /.",
      });
      return;
    }
    if (arguments_.length > 32) {
      restoreUnsavedPicks(change);
      setFeedback({
        section: "external-editor",
        message: "The external editor can have at most 32 arguments.",
      });
      return;
    }
    let updated = false;
    try {
      const access = threadAccessOf(draft.permissionMode);
      updated = await props.onUpdate({
        ...(change.defaultModel === undefined ? {} : { defaultModel: change.defaultModel }),
        defaultExecutionPolicy: access.executionPolicy,
        defaultPermissionPersistence: hostSettings.current.defaultPermissionPersistence,
        // The host keeps what it stored when a change leaves these out, so
        // only an Access change carries them.
        ...(change.permissionMode === undefined ? {} : { defaultAutoApprove: access.autoApprove }),
        ...(change.autoReviewer === undefined ? {} : { autoReviewer: change.autoReviewer }),
        ...(change.strictPreference === undefined
          ? {}
          : { defaultStrict: change.strictPreference }),
        requireGitRepository: draft.requireGitRepository,
        defaultDiffLayout: draft.defaultDiffLayout,
        // The host keeps the stored switch when a change leaves it out, so
        // only the change that flips it carries it.
        ...(change.bundledLanguageServer === undefined
          ? {}
          : { bundledLanguageServer: change.bundledLanguageServer }),
        ...(change.codeToolchains === undefined ? {} : { codeToolchains: change.codeToolchains }),
        ...(change.androidEmulatorSnapshotBoot === undefined
          ? {}
          : { androidEmulatorSnapshotBoot: change.androidEmulatorSnapshotBoot }),
        ...(change.restartContinuation === undefined
          ? {}
          : { restartContinuation: change.restartContinuation }),
        ...(change.coordinatorStarting === undefined
          ? {}
          : { coordinatorStarting: change.coordinatorStarting }),
        ...(change.coordinatorAutoReview === undefined
          ? {}
          : { coordinatorAutoReview: change.coordinatorAutoReview }),
        ...(change.coordinatorWorkerListing === undefined
          ? {}
          : { coordinatorWorkerListing: change.coordinatorWorkerListing }),
        ...(change.coordinatorOpenWorkerLimit === undefined
          ? {}
          : { coordinatorOpenWorkerLimit: change.coordinatorOpenWorkerLimit }),
        ...(change.windowsTerminalShell === undefined
          ? {}
          : { windowsTerminalShell: change.windowsTerminalShell }),
        ...(trimmedExecutable === ""
          ? {}
          : {
              externalEditor: {
                executable: trimmedExecutable,
                arguments: arguments_,
              },
            }),
      });
    } catch {
      updated = false;
    }
    if (!updated) restoreUnsavedPicks(change);
    setFeedback(updated ? undefined : { section, message: "Thread settings could not be saved." });
  }

  if (props.part === "coordinators") {
    return (
      <div className="code-settings">
        <SettingsSection
          description={
            props.onOpenSettings === undefined ? (
              COORDINATORS_NOTE
            ) : (
              <>
                {COORDINATORS_NOTE} The text every coordinator reads is on{" "}
                <OctantButton
                  onClick={() =>
                    props.onOpenSettings?.({
                      section: "instructions",
                      setting: "orchestration-instructions",
                    })
                  }
                  type="button"
                  variant="link"
                >
                  Instructions
                </OctantButton>
                .
              </>
            )
          }
          title="Coordinators"
        >
          <div className="setgroup">
            <SettingRow
              description="Whether a coordinator asks you before it starts a worker thread."
              more="A Project can make its own choice."
              focused={props.focusedSetting === "code-coordinator-starting"}
              label="Starting workers"
              scope="mode"
              settingId="code-coordinator-starting"
            >
              <OctantSelectField
                aria-label="Starting workers"
                className="settings-view__select window-no-drag"
                onValueChange={(value) => {
                  const option = COORDINATOR_STARTING_OPTIONS.find(
                    (candidate) => candidate.id === value,
                  );
                  if (option === undefined || option.id === coordinatorStarting) return;
                  setCoordinatorStarting(option.id);
                  void commit("coordinators", { coordinatorStarting: option.id });
                }}
                options={COORDINATOR_STARTING_OPTIONS}
                value={coordinatorStarting}
              />
            </SettingRow>
            <SettingRow
              description="Has a Reviewer on another provider check a finished worker's changes."
              more="A Project can make its own choice. It runs only where workers start without asking, and only when Model roles has a Builder and a model on another provider to use."
              focused={props.focusedSetting === "code-coordinator-auto-review"}
              label="Automatic worker review"
              scope="mode"
              settingId="code-coordinator-auto-review"
            >
              <div className="row">
                <ChooseBuilderFirst
                  onOpenModelRoles={
                    props.onOpenSettings === undefined
                      ? undefined
                      : () =>
                          props.onOpenSettings?.({
                            section: "orchestration",
                            setting: "model-roles",
                          })
                  }
                />
                <OctantSwitch
                  checked={coordinatorAutoReview}
                  label="Automatic worker review"
                  onCheckedChange={(checked) => {
                    setCoordinatorAutoReview(checked);
                    void commit("coordinators", { coordinatorAutoReview: checked });
                  }}
                />
              </div>
            </SettingRow>
            <SettingRow
              description="Where else worker threads are listed."
              more="You always find them in their coordinator's thread, and in Needs you when they need you."
              focused={props.focusedSetting === "code-coordinator-show-workers"}
              label="Show workers"
              scope="mode"
              settingId="code-coordinator-show-workers"
            >
              <CoordinatorWorkerListingSelect
                label="Show workers"
                onChange={(next) => {
                  setWorkerListing(next);
                  void commit("coordinators", { coordinatorWorkerListing: next });
                }}
                value={workerListing}
              />
            </SettingRow>
            <SettingRow
              description="How many workers one coordinator may have open at a time."
              more="Settled and archived workers don't count."
              focused={props.focusedSetting === "code-coordinator-open-workers"}
              label="Open workers per coordinator"
              scope="mode"
              settingId="code-coordinator-open-workers"
            >
              <OctantSelectField
                aria-label="Open workers per coordinator"
                className="settings-view__select window-no-drag"
                onValueChange={(value) => {
                  const limit = Number(value);
                  if (!isOpenWorkerLimit(limit) || limit === openWorkerLimit) return;
                  setOpenWorkerLimit(limit);
                  void commit("coordinators", { coordinatorOpenWorkerLimit: limit });
                }}
                options={OPEN_WORKER_LIMIT_OPTIONS}
                value={String(openWorkerLimit)}
              />
            </SettingRow>
            {props.children}
          </div>
          <CheckoutSettingsFeedbackSlot feedback={feedback} section="coordinators" />
        </SettingsSection>
      </div>
    );
  }
  if (props.part === "devices") {
    return (
      <div className="code-settings">
        <SettingsSection title="Devices">
          <div className="setgroup">
            <SettingRow
              description="Starts an emulator from a saved state instead of a cold boot of about a minute."
              label="Android snapshot boot"
              focused={props.focusedSetting === "code-android-snapshot-boot"}
              scope="mode"
              settingId="code-android-snapshot-boot"
            >
              <OctantSwitch
                checked={androidSnapshotBoot}
                label="Android snapshot boot"
                onCheckedChange={(checked) => {
                  setAndroidSnapshotBoot(checked);
                  void commit("devices", { androidEmulatorSnapshotBoot: checked });
                }}
              />
            </SettingRow>
          </div>
          <CheckoutSettingsFeedbackSlot feedback={feedback} section="devices" />
        </SettingsSection>
      </div>
    );
  }
  if (props.part === "editor") {
    return (
      <div className="code-settings">
        <SettingsSection title="Editor">
          <div className="setgroup">
            <SettingRow
              label="Default diff layout"
              focused={props.focusedSetting === "code-default-diff-layout"}
              scope="mode"
              settingId="code-default-diff-layout"
            >
              <OctantToggleGroup<CodeDiffLayout>
                aria-label="Default diff layout"
                onValueChange={(value) => {
                  const selected = value[0];
                  if (selected === undefined) return;
                  setDefaultDiffLayout(selected);
                  void commit("editor", { defaultDiffLayout: selected });
                }}
                value={[defaultDiffLayout]}
              >
                <OctantToggleGroupItem value="unified">Unified</OctantToggleGroupItem>
                <OctantToggleGroupItem value="side-by-side">Side by side</OctantToggleGroupItem>
              </OctantToggleGroup>
            </SettingRow>
            <SettingRow
              description="Shows type errors and lets you jump to definitions in the editor."
              more="It runs a language server that can only read the checkout."
              label="Language services"
              focused={props.focusedSetting === "code-language-services"}
              scope="mode"
              settingId="code-language-services"
            >
              <OctantSwitch
                checked={bundledLanguageServer}
                label="Language services"
                onCheckedChange={(checked) => {
                  setBundledLanguageServer(checked);
                  void commit("editor", { bundledLanguageServer: checked });
                }}
              />
            </SettingRow>
          </div>
          <CheckoutSettingsFeedbackSlot feedback={feedback} section="editor" />
        </SettingsSection>
        <CodeToolchainsSettings
          focusedSetting={props.focusedSetting}
          onUpdate={async (codeToolchains) => {
            const access = threadAccessOf(permissionMode);
            return await props.onUpdate({
              defaultExecutionPolicy: access.executionPolicy,
              defaultPermissionPersistence: hostSettings.current.defaultPermissionPersistence,
              codeToolchains,
            });
          }}
          readInventory={props.readCodeToolchains}
          settings={props.settings.codeToolchains}
        />
        <TerminalSettings
          focusedSetting={props.focusedSetting}
          {...(hostPlatform !== "win32"
            ? {}
            : {
                shell: (
                  <SettingRow
                    description="The shell new terminals open with."
                    more="On Windows, terminals run only at Full access."
                    focused={props.focusedSetting === "code-terminal-shell"}
                    label="Terminal shell"
                    scope="mode"
                    settingId="code-terminal-shell"
                  >
                    <OctantSelectField
                      aria-label="Terminal shell"
                      className="settings-view__select window-no-drag"
                      onValueChange={(value) => {
                        const option = WINDOWS_TERMINAL_SHELL_OPTIONS.find(
                          (candidate) => candidate.id === value,
                        );
                        if (option === undefined || option.id === windowsShell) return;
                        setWindowsShell(option.id);
                        void commit("terminal", { windowsTerminalShell: option.id });
                      }}
                      options={WINDOWS_TERMINAL_SHELL_OPTIONS}
                      value={windowsShell}
                    />
                  </SettingRow>
                ),
                feedback: <CheckoutSettingsFeedbackSlot feedback={feedback} section="terminal" />,
              })}
        />
        <SettingsSection title="External editor">
          <div className="setgroup">
            <SettingRow
              description="The full path of the editor that opens your files."
              label="External editor executable"
              scope="app"
              settingId="code-editor-executable"
            >
              <OctantInput
                aria-label="External editor executable"
                className="settings-view__text-input"
                id="code-editor-executable"
                onBlur={() => void commit("external-editor", {})}
                onChange={(event) => setExecutable(event.currentTarget.value)}
                placeholder="/usr/local/bin/code"
                type="text"
                value={executable}
              />
            </SettingRow>
            <SettingRow
              description={
                <>
                  One argument per line. Octant fills in {"{file}"}, {"{line}"} and {"{column}"}.
                </>
              }
              label="External editor arguments"
              scope="app"
              settingId="code-editor-arguments"
            >
              <OctantTextarea
                aria-label="External editor arguments"
                className="settings-view__text-input"
                id="code-editor-arguments"
                onBlur={() => void commit("external-editor", {})}
                onChange={(event) => setArgumentsText(event.currentTarget.value)}
                placeholder={"--goto\n{file}:{line}:{column}"}
                value={argumentsText}
              />
            </SettingRow>
          </div>
          <CheckoutSettingsFeedbackSlot feedback={feedback} section="external-editor" />
        </SettingsSection>
      </div>
    );
  }
  return (
    <div className="code-settings">
      <SettingsSection
        description="The access level new threads start with unless a Project sets its own."
        title="Access"
      >
        <div className="setgroup">
          <SettingRow
            description={
              permissionMode === "full-access" && strictPreference !== false
                ? FULL_ACCESS_UNDER_STRICT_NOTE
                : DEFAULT_ACCESS_NOTES[permissionMode]
            }
            more={
              permissionMode !== "full-access"
                ? DEFAULT_ACCESS_MORE[permissionMode]
                : strictPreference === false
                  ? `Agents can also read protected files such as SSH and cloud keys. ${FULL_ACCESS_REDACTION}`
                  : `Agents can still ask you about some actions, such as a command that has to leave the sandbox. ${FULL_ACCESS_REDACTION}`
            }
            focused={props.focusedSetting === "checkout-default-access"}
            label="Default access"
            scope="mode"
            settingId="checkout-default-access"
          >
            <OctantSelectField
              aria-label="Default access"
              className="settings-view__select window-no-drag"
              onValueChange={(value) => {
                const option = MODE_OPTIONS.find((candidate) => candidate.id === value);
                if (option === undefined) return;
                fullAccessWarning.guard(option.id, () => {
                  setPermissionMode(option.id);
                  void commit("access", { permissionMode: option.id });
                });
              }}
              options={MODE_OPTIONS}
              value={permissionMode}
            />
          </SettingRow>
          <SettingRow
            description="Chooses who approves actions for you in threads on Auto."
            more="Provider's own uses Octant Shield where the provider has no reviewer. A Project can choose another."
            focused={props.focusedSetting === "checkout-auto-reviewer"}
            label="Auto reviewer"
            scope="mode"
            settingId="checkout-auto-reviewer"
          >
            <OctantSelectField
              aria-label="Auto reviewer"
              className="settings-view__select window-no-drag"
              onValueChange={(value) => {
                const option = AUTO_REVIEWER_OPTIONS.find((candidate) => candidate.id === value);
                if (option === undefined || option.id === autoReviewer) return;
                setAutoReviewer(option.id);
                void commit("access", { autoReviewer: option.id });
              }}
              options={AUTO_REVIEWER_OPTIONS}
              value={autoReviewer}
            />
          </SettingRow>
          <SettingRow
            description="Strict keeps provider sign-ins, SSH keys and cloud credentials protected."
            more={
              hostPlatform === "win32"
                ? "On Windows, Strict works at Full access with Codex, in Codex's own sandbox. Other providers and lower access levels do not start and say why. Changes apply to the next turn."
                : "It applies at every access level, and agents still ask where they would otherwise. Changes apply to the next turn."
            }
            focused={props.focusedSetting === "checkout-strict"}
            label="Strict"
            scope="mode"
            settingId="checkout-strict"
          >
            <StrictPreferenceControl
              value={strictPreference}
              onChange={(value) => {
                if (typeof value !== "boolean") return;
                setStrictPreference(value);
                void commit("access", { strictPreference: value });
              }}
            />
          </SettingRow>
        </div>
        <CheckoutSettingsFeedbackSlot feedback={feedback} section="access" />
      </SettingsSection>
      {fullAccessWarning.dialog}
      <SettingsSection title="New threads">
        <div className="setgroup">
          <SettingRow
            focused={props.focusedSetting === "checkout-default-model"}
            label="Default model"
            scope="host"
            settingId="checkout-default-model"
          >
            <ComposerModelPicker
              ariaLabel="Default provider and model for general threads"
              groups={modelGroups}
              disabled={modelBusy}
              menuSide="bottom"
              rememberChoice={false}
              selectedModelId={props.settings.defaultModel?.modelId}
              selectedProviderInstanceId={props.settings.defaultModel?.providerInstanceId}
              setupVariant="secondary"
              unselectedLabel="Choose per thread"
              onOpenSettings={props.onOpenProviders}
              onSelect={async (selection) => {
                setModelBusy(true);
                try {
                  await commit("thread-defaults", {
                    defaultModel: {
                      providerInstanceId: selection.providerInstanceId,
                      modelId: selection.modelId,
                    },
                  });
                } finally {
                  setModelBusy(false);
                }
              }}
            />
          </SettingRow>
          <SettingRow
            description="Lets threads start only in a folder that uses Git."
            more="A folder that holds Git repositories counts too. Off, a thread can start without Git, and then has no branches, diffs or pull requests."
            label="Require a Git repository"
            focused={props.focusedSetting === "checkout-require-git"}
            scope="mode"
            settingId="checkout-require-git"
          >
            <OctantSwitch
              checked={requireGitRepository}
              label="Require a Git repository"
              onCheckedChange={(checked) => {
                setRequireGitRepository(checked);
                void commit("thread-defaults", { requireGitRepository: checked });
              }}
            />
          </SettingRow>
          <SettingRow
            description="Picks up interrupted work after a crash, quit or restart."
            more="A thread that may already have pushed or opened a pull request waits for you instead."
            focused={props.focusedSetting === "checkout-restart-continuation"}
            label="Continue after restart"
            scope="mode"
            settingId="checkout-restart-continuation"
          >
            <OctantSwitch
              checked={restartContinuation}
              label="Continue after restart"
              onCheckedChange={(checked) => {
                setRestartContinuation(checked);
                void commit("thread-defaults", { restartContinuation: checked });
              }}
            />
          </SettingRow>
        </div>
        <CheckoutSettingsFeedbackSlot feedback={feedback} section="thread-defaults" />
      </SettingsSection>
    </div>
  );
}

function CheckoutSettingsFeedbackSlot(props: {
  readonly feedback: CheckoutSettingsFeedback | undefined;
  readonly section: CheckoutSettingsSectionId;
}) {
  const message = props.feedback?.section === props.section ? props.feedback.message : undefined;
  return (
    <div className="settings-feedback-slot" aria-live="polite">
      {message === undefined ? null : (
        <OctantFieldError className="settings-section-line">{message}</OctantFieldError>
      )}
    </div>
  );
}
