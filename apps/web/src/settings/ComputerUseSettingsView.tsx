import { useState, type ReactNode } from "react";
import { ComputerUseSetup, computerUseWorks } from "./ComputerUseSetup";
import { useComputerUseSetup, type ComputerBridge } from "./useComputerUseSetup";
import {
  type ComputerUseSettings,
  type ComputerUseStatus,
} from "@octant/contracts/computer-use-plugin";
import type { HostPlatform } from "@octant/contracts/host";
import type {
  RememberedComputerUseApp,
  RememberedDesktopFileTransfer,
  ShellSettings,
} from "@octant/contracts/shell";
import { thisComputerName, useHostPlatform } from "../platform";
import { getInjectedHostBridge } from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import {
  SettingRow,
  SettingsEmptyRow,
  SettingsFold,
  SettingsSection,
  SettingsStateWord,
} from "./primitives";

const NO_REMEMBERED_APPS: ReadonlyArray<RememberedComputerUseApp> = [];
const NO_REMEMBERED_DESKTOP_FILES: ReadonlyArray<RememberedDesktopFileTransfer> = [];
const NO_PROJECT_NAMES: ReadonlyMap<string, string> = new Map();

const UPDATE_LABELS: Readonly<Record<ComputerUseStatus["update"], string>> = {
  idle: "Not checked yet",
  checking: "Checking for updates…",
  downloading: "Downloading update…",
  staged: "Update ready when computer-use threads finish",
  current: "Up to date",
  failed: "Update unavailable",
};

interface Standing {
  readonly tone: "ok" | "attention" | "failed" | "off";
  readonly word: string;
}

/**
 * How Computer use is doing on this computer, in one word: what is left of its
 * three steps (two permissions and a working test) once it is on. A computer
 * that cannot use its own apps still runs disposable desktops while it is on,
 * so its word names those. A window that cannot ask has no word for it.
 */
function computerUseStanding(input: {
  readonly unable: boolean;
  readonly canAsk: boolean;
  readonly enabled: boolean;
  readonly status: ComputerUseStatus | undefined;
  readonly unreadable: boolean;
}): Standing | undefined {
  if (input.unable) {
    return { tone: "off", word: input.enabled ? "Disposable desktops only" : "Off" };
  }
  if (!input.canAsk) return undefined;
  if (input.unreadable || input.status?.permissionsUnavailable === true) {
    return { tone: "failed", word: "Couldn’t check" };
  }
  if (input.status === undefined) return { tone: "off", word: "Checking…" };
  if (!input.enabled) return { tone: "off", word: "Off" };
  if (computerUseWorks(input.status, input.enabled)) return { tone: "ok", word: "Ready" };
  // Without its driver no step can finish; the row under them says what to do.
  if (input.status.driver === "failed" || input.status.driver === "unavailable") {
    return { tone: "failed", word: "Driver not working" };
  }
  const steps =
    (input.status.permissions.accessibility ? 0 : 1) +
    (input.status.permissions.screenRecording ? 0 : 1) +
    1;
  return { tone: "attention", word: steps === 1 ? "Needs 1 step" : `Needs ${String(steps)} steps` };
}

const ASKS_UNDER_STRICT = "Under Strict, each app asks you first.";
const DESKTOPS_FOLLOW_IT =
  "Disposable desktops follow this switch too: turning it off ends any that are running.";

/**
 * What the switch does here. It decides two things: whether agents may use the
 * computer's own apps, and whether anyone may start or use a disposable
 * desktop. Where the computer cannot do the first, the row is about the second.
 * A window that cannot ask the computer has no set-up rows, so its one sentence
 * says where to set it up, and it calls the computer a Mac only when the
 * computer has said it is one.
 */
function computerUseWords(input: {
  readonly unable: boolean;
  readonly canAsk: boolean;
  readonly hostPlatform: HostPlatform | undefined;
}): { readonly description: string; readonly more: string } {
  const computer = thisComputerName(input.hostPlatform);
  const appsNeed = `Using ${computer}'s own apps needs the Octant desktop app on an Apple Silicon Mac.`;
  if (input.unable) {
    return {
      description: "Lets you and agents use disposable desktops here.",
      more: `${appsNeed} Turning this off ends any desktop that is running.`,
    };
  }
  if (input.canAsk) {
    return {
      description: `Lets agents on a supported provider use apps on ${computer}. ${ASKS_UNDER_STRICT}`,
      more: DESKTOPS_FOLLOW_IT,
    };
  }
  return {
    description:
      input.hostPlatform === "darwin"
        ? "Lets agents use apps on this Mac once you set it up in the Octant desktop app."
        : "Lets agents use apps on a Mac once you set it up in the Octant desktop app there.",
    more: `${ASKS_UNDER_STRICT} Works for agents on a supported provider. ${appsNeed} ${DESKTOPS_FOLLOW_IT}`,
  };
}

/**
 * Settings › Computer use. It opens with one row that says how Computer use is
 * doing here, and whose switch shows and changes the saved choice on every
 * computer. Where the computer's own apps cannot be used, and in a window that
 * cannot ask the computer, the set-up and driver rows stop there; the rest of
 * the page (what was remembered, disposable desktops, devices) holds on every
 * computer. While it needs set-up the steps stand open under the row, and once
 * it works they fold away.
 */
export function ComputerUseSettingsView(props: {
  readonly settings: ComputerUseSettings;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => Promise<boolean> | boolean | void;
  readonly focusedSetting?: string | undefined;
  readonly rememberedApps?: ReadonlyArray<RememberedComputerUseApp>;
  readonly rememberedDesktopFiles?: ReadonlyArray<RememberedDesktopFileTransfer>;
  readonly projectNames?: ReadonlyMap<string, string>;
  readonly bridge?: ComputerBridge;
  /** The page's other sections, between what is remembered and the tools. */
  readonly children?: ReactNode;
  /** The device tools' own rows, in the same fold as the driver's. */
  readonly deviceTools?: ReactNode;
}) {
  const bridge = props.bridge ?? getInjectedHostBridge();
  const hostPlatform = useHostPlatform();
  const computer = thisComputerName(hostPlatform);
  const setup = useComputerUseSetup(bridge, props.settings.enabled);
  const { status, error, busy, run } = setup;
  const supported = status?.supported === true;
  const canUpdate = supported && bridge?.checkComputerUseUpdates !== undefined;
  // Known to be unable to use its own apps: it is no Mac, or its own app
  // answers that it cannot.
  const unable =
    (hostPlatform !== undefined && hostPlatform !== "darwin") || status?.supported === false;
  // Only a desktop app that answers for this computer has anything to set up. A
  // browser or a paired device cannot ask, which says nothing about the computer.
  const canAsk = !unable && bridge?.getComputerUseStatus !== undefined;
  const standing = computerUseStanding({
    unable,
    canAsk,
    enabled: props.settings.enabled,
    status,
    unreadable: error !== undefined && status === undefined,
  });
  const works = computerUseWorks(status, props.settings.enabled);
  const rememberedApps = props.rememberedApps ?? NO_REMEMBERED_APPS;
  const projectNames = props.projectNames ?? NO_PROJECT_NAMES;
  const [forgettingKey, setForgettingKey] = useState<string>();
  const forgetApp = async (entry: RememberedComputerUseApp) => {
    const key = `${String(entry.projectId)}\0${entry.appId}`;
    setForgettingKey(key);
    try {
      await props.onSettingsChange({
        rememberedComputerUseApps: rememberedApps.filter(
          (candidate) =>
            String(candidate.projectId) !== String(entry.projectId) ||
            candidate.appId !== entry.appId,
        ),
      });
    } finally {
      setForgettingKey(undefined);
    }
  };
  const rememberedDesktopFiles = props.rememberedDesktopFiles ?? NO_REMEMBERED_DESKTOP_FILES;
  const forgetDesktopFiles = async (entry: RememberedDesktopFileTransfer) => {
    const key = `desktop-files\0${String(entry.projectId)}`;
    setForgettingKey(key);
    try {
      await props.onSettingsChange({
        rememberedDesktopFileTransfers: rememberedDesktopFiles.filter(
          (candidate) => String(candidate.projectId) !== String(entry.projectId),
        ),
      });
    } finally {
      setForgettingKey(undefined);
    }
  };
  return (
    <section
      aria-label="Computer use"
      className="settings-section-stack"
      id="settings-computer-use"
    >
      <SettingsSection title={`On ${computer}`}>
        <div className="setgroup">
          <SettingRow
            focused={props.focusedSetting === "computer-use-enabled"}
            settingId="computer-use-enabled"
            label="Computer use"
            {...computerUseWords({ unable, canAsk, hostPlatform })}
            scope="host"
          >
            {standing === undefined ? null : (
              <span role="status">
                <SettingsStateWord tone={standing.tone}>{standing.word}</SettingsStateWord>
              </span>
            )}
            <OctantSwitch
              label="Enable Computer use"
              describedBy="computer-use-enabled-description"
              checked={props.settings.enabled}
              disabled={busy}
              onCheckedChange={(enabled) =>
                props.onSettingsChange({ computerUse: { ...props.settings, enabled } })
              }
            />
          </SettingRow>
          {canAsk && works ? (
            <SettingsFold state="All set" title="Permissions and test">
              <ComputerUseSetup
                settings={props.settings}
                onSettingsChange={props.onSettingsChange}
                bridge={bridge}
                setup={setup}
              />
            </SettingsFold>
          ) : null}
        </div>
      </SettingsSection>
      {canAsk && !works ? (
        <SettingsSection title="Set up">
          <div className="setgroup">
            <ComputerUseSetup
              settings={props.settings}
              onSettingsChange={props.onSettingsChange}
              bridge={bridge}
              setup={setup}
            />
          </div>
        </SettingsSection>
      ) : null}
      {/* Both remembered lists are fold rows of one group, as Permissions'
          remembered approvals are; as two folded cards they were a second fold
          look. A remembered grant is authority, so one that exists opens its
          fold (the key opens it again once the first one arrives). */}
      <SettingsSection title="Remembered approvals">
        <div className="setgroup">
          <SettingsFold
            defaultOpen={rememberedApps.length > 0}
            key={rememberedApps.length > 0 ? "apps" : "no-apps"}
            state={
              rememberedApps.length === 0
                ? "None"
                : rememberedApps.length === 1
                  ? "1 app"
                  : `${rememberedApps.length} apps`
            }
            // With none to land on, a link to them lands on the fold.
            {...(rememberedApps.length === 0
              ? {
                  focused: props.focusedSetting === "computer-use-remembered-apps",
                  settingId: "computer-use-remembered-apps",
                }
              : {})}
            title="Remembered applications"
          >
            {rememberedApps.length === 0 ? (
              <SettingsEmptyRow>
                None yet. With Strict on, choose “Remember for this Project” when an agent asks to
                use an app and the app is listed here.
              </SettingsEmptyRow>
            ) : (
              <div className="setgroup">
                {rememberedApps.map((entry, index) => {
                  const key = `${String(entry.projectId)}\0${entry.appId}`;
                  const projectName = projectNames.get(String(entry.projectId)) ?? "Project";
                  return (
                    <SettingRow
                      description="Threads there use it under Strict without asking."
                      focused={
                        index === 0 && props.focusedSetting === "computer-use-remembered-apps"
                      }
                      key={key}
                      label={`${entry.appId} · ${projectName}`}
                      scope="host"
                      settingId={
                        index === 0
                          ? "computer-use-remembered-apps"
                          : `computer-use-remembered-apps-${index}`
                      }
                    >
                      <OctantButton
                        disabled={forgettingKey === key}
                        onClick={() => void forgetApp(entry)}
                        size="sm"
                        type="button"
                        variant="secondary"
                      >
                        Forget
                      </OctantButton>
                    </SettingRow>
                  );
                })}
              </div>
            )}
          </SettingsFold>
          <SettingsFold
            defaultOpen={rememberedDesktopFiles.length > 0}
            key={rememberedDesktopFiles.length > 0 ? "files" : "no-files"}
            state={
              rememberedDesktopFiles.length === 0
                ? "None"
                : rememberedDesktopFiles.length === 1
                  ? "1 Project"
                  : `${rememberedDesktopFiles.length} Projects`
            }
            {...(rememberedDesktopFiles.length === 0
              ? {
                  focused: props.focusedSetting === "computer-use-remembered-desktop-files",
                  settingId: "computer-use-remembered-desktop-files",
                }
              : {})}
            title="Remembered desktop files"
          >
            {rememberedDesktopFiles.length === 0 ? (
              <SettingsEmptyRow>
                None yet. With Strict on, choose “Remember for this Project” when an agent asks to
                send a file to a desktop and the Project is listed here.
              </SettingsEmptyRow>
            ) : (
              <div className="setgroup">
                {rememberedDesktopFiles.map((entry, index) => {
                  const key = `desktop-files\0${String(entry.projectId)}`;
                  const projectName = projectNames.get(String(entry.projectId)) ?? "Project";
                  return (
                    <SettingRow
                      description="Agents there send files into their desktops under Strict without asking."
                      focused={
                        index === 0 &&
                        props.focusedSetting === "computer-use-remembered-desktop-files"
                      }
                      key={key}
                      label={projectName}
                      scope="host"
                      settingId={
                        index === 0
                          ? "computer-use-remembered-desktop-files"
                          : `computer-use-remembered-desktop-files-${index}`
                      }
                    >
                      <OctantButton
                        disabled={forgettingKey === key}
                        onClick={() => void forgetDesktopFiles(entry)}
                        size="sm"
                        type="button"
                        variant="secondary"
                      >
                        Forget
                      </OctantButton>
                    </SettingRow>
                  );
                })}
              </div>
            )}
          </SettingsFold>
        </div>
      </SettingsSection>
      {props.children}
      {/* What Octant keeps current by itself is one fold, last: the driver on a
          computer that can run it, then the device tools. */}
      <div className="setgroup">
        <SettingsFold
          {...(status === undefined || !canAsk ? {} : { state: UPDATE_LABELS[status.update] })}
          title="Tool updates"
        >
          {!canAsk ? null : (
            <>
              <SettingRow
                focused={props.focusedSetting === "computer-use-version"}
                settingId="computer-use-version"
                label="Installed driver"
                description="Octant's own copy, apart from any you installed yourself."
                scope="host"
              >
                <span>
                  {status?.version === undefined ? "Unavailable" : `CuaDriver ${status.version}`}
                </span>
              </SettingRow>
              <SettingRow
                focused={props.focusedSetting === "computer-use-automatic-updates"}
                settingId="computer-use-automatic-updates"
                label="Update the driver automatically"
                description="Checks daily and upgrades after computer-use threads finish."
                scope="host"
              >
                <OctantSwitch
                  label="Automatically update Computer use"
                  describedBy="computer-use-automatic-updates-description"
                  checked={props.settings.automaticUpdates}
                  disabled={busy || !canUpdate}
                  onCheckedChange={(automaticUpdates) =>
                    props.onSettingsChange({
                      computerUse: {
                        ...props.settings,
                        automaticUpdates,
                        automaticUpdatesChosen: true,
                      },
                    })
                  }
                />
              </SettingRow>
              <SettingRow
                focused={props.focusedSetting === "computer-use-update-check"}
                settingId="computer-use-update-check"
                label="Driver update check"
                description={
                  // The answer reads under the row's name, with the row's width,
                  // and the threads still running say why an update waits.
                  <span role="status">
                    {status === undefined ? "Checking driver…" : UPDATE_LABELS[status.update]}
                    {status?.activeSessions
                      ? ` · ${status.activeSessions} computer-use thread${status.activeSessions === 1 ? "" : "s"} active`
                      : ""}
                  </span>
                }
                scope="host"
              >
                <OctantButton
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={busy || !canUpdate}
                  onClick={() => void run(bridge?.checkComputerUseUpdates)}
                >
                  Check for updates
                </OctantButton>
              </SettingRow>
            </>
          )}
          {props.deviceTools}
        </SettingsFold>
      </div>
    </section>
  );
}
