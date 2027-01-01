import { ChevronDown, ChevronUp } from "../ui/icons";
import type {
  ProviderCliInstallDriverKind,
  ProviderDriverKind,
  ProviderInstance,
  ProviderInstanceId,
} from "@octant/contracts";
import { isNewerProviderRelease, supportsProviderCliUpdate } from "@octant/domain";
import { useEffect, useId, useState, type ReactNode } from "react";
import { AccountSignIn, signsInWithOwnCli } from "../providers/AccountSignIn";
import {
  AddProviderWizard,
  GENERAL_PROVIDER_TYPES,
  type AddProviderWizardProps,
} from "../providers/wizard/AddProviderWizard";
import {
  detectedBinaryPath,
  suggestedProviderName,
} from "../providers/wizard/addProviderWizardModel";
import type { ProviderCreateProviderType } from "../providers/configuration/ProviderCreateForm";
import type { ProviderSettingsViewProps } from "../providers/ProviderSettingsView";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { ProviderGlyph } from "../providers/ProviderGlyph";
import {
  INSTALLER_SITE,
  installableDriverKind,
  providerCliInstallSentence,
} from "../providers/providerCliInstallCopy";
import type { ProviderCliInstallOutcome } from "../providers/providerCliInstallRequests";
import { thisComputerName, useHostPlatform } from "../platform";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { FirstRunRow, type FirstRunRowTone } from "./FirstRunRow";
import type {
  FirstRunDiscoveryNotice,
  FirstRunProviderInstallation,
  FirstRunProviderReadiness,
  FirstRunProviderState,
  FirstRunReadinessOverall,
  FirstRunReadinessSummary,
} from "./firstRunReadinessModel";

/** Only what waits for the person or went wrong has a mark; the switch says the rest. */
function providerStateTone(state: FirstRunProviderState): FirstRunRowTone | undefined {
  if (state === "unreachable" || state === "incompatible") return "negative";
  if (
    state === "degraded" ||
    state === "no-models" ||
    state === "authentication-required" ||
    state === "credential-unavailable"
  ) {
    return "held";
  }
  return undefined;
}

// The host owns authentication and credential repair. The button opens the
// provider settings that explain the available remedy for this runtime.
const SETTINGS_ACTIONS: Partial<Record<FirstRunProviderState, string>> = {
  "authentication-required": "Sign in via Settings",
  "credential-unavailable": "Review credentials",
  "no-models": "Review models",
  unreachable: "Check connection settings",
  incompatible: "Review compatibility",
  degraded: "Review details",
};

export type FirstRunProviderSetup = Omit<
  AddProviderWizardProps,
  "preset" | "onClose" | "providerTypes" | "authentication"
> &
  Pick<
    ProviderSettingsViewProps,
    | "onBeginProviderAuthentication"
    | "onCompleteProviderAuthentication"
    | "onCancelProviderAuthentication"
    | "onOpenExternalUrl"
    | "onUpdateProviderCli"
    | "updatingIds"
    | "latestVersions"
  >;

export interface FirstRunProviderStepProps {
  readonly setup?: FirstRunProviderSetup | undefined;
  readonly readiness: FirstRunReadinessSummary;
  readonly discoveryNotice?: FirstRunDiscoveryNotice;
  readonly onOpenProviderSettings: () => void;
  /**
   * The Add provider dialog this step opened has closed, and no
   * provider was ready when it opened. A dialog cancelled over a provider that
   * was already ready leaves the person on this step.
   */
  readonly onSetupClosed?: () => void;
  /** Resolves once the scan has answered. */
  readonly onRescan: () => Promise<unknown>;
  readonly scanning: boolean;
  /**
   * Turn a configured provider on or off from this step. First run may enable
   * a detected Claude Code or Codex; every other detected runtime still
   * arrives switched off, so Turn on is how those get turned on here.
   */
  readonly onSetProviderEnabled?: (instanceId: ProviderInstanceId, enabled: boolean) => void;
  /**
   * Installs a missing Claude Code or Codex on the host. On success the row
   * switches it on and looks again, so its state comes from the host.
   */
  readonly onInstallProviderCli?: (
    driverKind: ProviderCliInstallDriverKind,
  ) => Promise<ProviderCliInstallOutcome>;
  readonly onStopProviderCliInstall?: (driverKind: ProviderCliInstallDriverKind) => Promise<void>;
}

/** One provider in the list: an account the host holds, or a kind it supports and has none of. */
interface ProviderRow {
  /** The account, or `kind:<driver>`, so a row keeps its place when its account arrives. */
  readonly key: string;
  readonly driverKind: ProviderDriverKind;
  readonly displayName: string;
  readonly label: string;
  readonly installation: FirstRunProviderInstallation;
  readonly account: FirstRunProviderReadiness | undefined;
}

const kindKey = (driverKind: ProviderDriverKind) => `kind:${driverKind}`;

/**
 * The kinds Octant supports and this host has no account for, the ones it can
 * install first, then what the scan found, then the rest: the nearest to
 * working stands highest. A computer with nothing on it lists them all.
 */
function supportedRows(
  setup: FirstRunProviderSetup,
  accounts: ReadonlyArray<FirstRunProviderReadiness>,
  scanning: boolean,
): ReadonlyArray<ProviderRow> {
  const held = new Set(accounts.map((account) => account.driverKind));
  const snapshot = setup.discoverySnapshot;
  const rank = (row: ProviderRow) => {
    if (installableDriverKind(row.driverKind) !== undefined) return 0;
    return row.installation === "installed" ? 1 : 2;
  };
  return GENERAL_PROVIDER_TYPES.filter((type) => !held.has(type))
    .map((type): ProviderRow => {
      const found = snapshot?.candidates.some((candidate) => candidate.driverKind === type);
      // Only a finished scan that looked for this kind can say it is missing.
      const lookedFor =
        !scanning &&
        snapshot?.status === "completed" &&
        snapshot.searchedDirectories?.some((entry) => entry.driverKind === type) === true;
      return {
        key: kindKey(type),
        driverKind: type,
        displayName: suggestedProviderName(type, []),
        label: found
          ? "Installed"
          : scanning
            ? "Checking"
            : lookedFor
              ? "Not installed"
              : "Not set up",
        installation: found ? "installed" : lookedFor ? "not-installed" : "unknown",
        account: undefined,
      };
    })
    .sort((left, right) => rank(left) - rank(right));
}

type InstallProgress =
  | { readonly state: "idle" }
  | { readonly state: "installing" }
  | { readonly state: "failed"; readonly message: string };

/** A row's one button: what it says, what it is called and what it does. */
interface RowAction {
  readonly text: string;
  readonly name: string;
  /** What pressing it does, where the words on the button cannot say it. */
  readonly description?: string;
  readonly run: () => void;
  readonly disabled?: boolean;
  /** A provider that works needs nothing from the person, so its button is a mark. */
  readonly quiet?: boolean;
  /** Set where the button opens the row's own panel. */
  readonly expanded?: boolean;
}

interface FirstRunProviderRowProps extends Pick<
  FirstRunProviderStepProps,
  | "setup"
  | "onOpenProviderSettings"
  | "onSetProviderEnabled"
  | "onInstallProviderCli"
  | "onStopProviderCliInstall"
> {
  readonly row: ProviderRow;
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  /** Another row is signing in: nothing else may start until it is done. */
  readonly waiting: ProviderInstanceId | undefined;
  readonly onWaitingChange: (waiting: ProviderInstanceId | undefined) => void;
  /** This row asked for the setup message under it. */
  readonly feedback: boolean;
  readonly onFeedback: () => void;
  /** Rows stay where they are from here on. */
  readonly onHold: () => void;
  readonly onSetUp: (type: ProviderCreateProviderType) => void;
  /** The runtime is on the host; look for it and switch it on. */
  readonly onInstalled: () => Promise<void>;
}

/**
 * Mark, name, one state word and, at the end, a switch for an account the host
 * holds or the one step that gets it there. What else an account can do here
 * stands in the panel its Manage opens. The switch is one element through every
 * state: turning a provider on keeps the focus while the row becomes one to
 * manage.
 */
function FirstRunProviderRow(props: FirstRunProviderRowProps) {
  const { row, setup, expanded } = props;
  const { displayName, account } = row;
  const [install, setInstall] = useState<InstallProgress>({ state: "idle" });
  const [signInRequests, setSignInRequests] = useState(0);
  const [opening, setOpening] = useState(false);

  const id = account?.instanceId;
  const instance: ProviderInstance | undefined = setup?.instances.find((entry) => entry.id === id);
  const tone = account === undefined ? undefined : providerStateTone(account.state);
  const off = account?.state === "disabled";
  const canManage =
    setup !== undefined && instance?.enabled === true && row.installation !== "not-installed";
  const signingIn = id !== undefined && props.waiting === id;
  const signsIn =
    canManage &&
    (account?.state === "authentication-required" || signingIn) &&
    signsInWithOwnCli(instance);
  const checking = id !== undefined && setup?.probingIds.has(id) === true;
  const updating = id !== undefined && setup?.updatingIds?.has(id) === true;
  const busy = checking || updating || setup?.busy === true || signingIn;
  const version = id === undefined ? undefined : setup?.observedByInstance.get(id)?.detectedVersion;
  const latest = id === undefined ? undefined : setup?.latestVersions?.get(id);
  const canUpdate =
    canManage &&
    setup.onUpdateProviderCli !== undefined &&
    supportsProviderCliUpdate(instance.driverKind);
  const update =
    canUpdate &&
    latest !== undefined &&
    version !== undefined &&
    isNewerProviderRelease(latest, version);
  const installable =
    row.installation === "not-installed" && props.onInstallProviderCli !== undefined
      ? installableDriverKind(row.driverKind)
      : undefined;
  const settingsAction = account === undefined ? undefined : SETTINGS_ACTIONS[account.state];

  const runInstall = async (driverKind: ProviderCliInstallDriverKind) => {
    if (props.onInstallProviderCli === undefined) return;
    setInstall({ state: "installing" });
    const outcome = await props.onInstallProviderCli(driverKind);
    if (outcome.status === "failed") {
      setInstall({ state: "failed", message: outcome.message });
      return;
    }
    try {
      await props.onInstalled();
    } finally {
      setInstall({ state: "idle" });
    }
  };

  const { onSetProviderEnabled } = props;
  const switches =
    id !== undefined && onSetProviderEnabled !== undefined && row.installation !== "not-installed";
  const action = ((): RowAction | undefined => {
    if (installable !== undefined) {
      if (install.state === "installing") {
        return {
          text: "Stop",
          name: `Stop installing ${displayName}`,
          run: () => void props.onStopProviderCliInstall?.(installable),
        };
      }
      return {
        text: install.state === "failed" ? "Try again" : "Install",
        name:
          install.state === "failed"
            ? `Try again to install ${displayName}`
            : `Install ${displayName}`,
        description: providerCliInstallSentence(installable, displayName),
        run: () => void runInstall(installable),
        disabled: props.waiting !== undefined,
      };
    }
    // A runtime that is missing and that Octant cannot install: its page in
    // Settings says where it comes from.
    if (row.installation === "not-installed" || (account === undefined && setup === undefined)) {
      return { text: "Set up", name: `Set up ${displayName}`, run: props.onOpenProviderSettings };
    }
    if (account === undefined || id === undefined) {
      const type = GENERAL_PROVIDER_TYPES.find((kind) => kind === row.driverKind);
      return {
        text: "Set up",
        name: `Set up ${displayName}`,
        run:
          type === undefined || row.installation !== "installed"
            ? props.onOpenProviderSettings
            : () => props.onSetUp(type),
        disabled: props.waiting !== undefined || setup?.busy === true,
      };
    }
    // The switch turns it on; there is nothing to manage until then.
    if (off) return undefined;
    if (signsIn) {
      return {
        text: signingIn ? "Signing in…" : "Sign in",
        name: `Sign in ${displayName}`,
        run: () => setSignInRequests((current) => current + 1),
        disabled: busy || opening || props.waiting !== undefined,
      };
    }
    if (canManage) {
      return {
        text: "Manage",
        name: `Manage ${displayName}`,
        run: () => {
          props.onHold();
          props.onExpandedChange(!expanded);
        },
        quiet: account.usable,
        expanded,
      };
    }
    return {
      text: "Manage",
      name: `Manage ${displayName} in Settings`,
      run: props.onOpenProviderSettings,
      quiet: account.usable,
    };
  })();

  const icon = action?.quiet === true && action.expanded !== undefined;
  const failed = install.state === "failed" ? install.message : undefined;
  const installing = installable !== undefined && install.state === "installing";
  return (
    <FirstRunRow
      data-installation={row.installation}
      data-managing={(canManage && expanded && !signsIn) || undefined}
      data-state={account?.state ?? "not-set-up"}
      icon={<ProviderGlyph displayName={displayName} driverKind={row.driverKind} size={18} />}
      name={
        <>
          {displayName}
          {expanded && version !== undefined ? (
            <span className="first-run__version">
              {update ? `${version} → ${latest}` : version}
            </span>
          ) : null}
        </>
      }
      live={installable !== undefined}
      quiet={account === undefined || off || row.installation === "not-installed"}
      tone={failed === undefined ? (installing ? "progress" : tone) : "negative"}
      note={
        failed ??
        (installing ? (
          `Installing ${displayName}…`
        ) : (
          <>
            {row.label}
            {update && !expanded && !signsIn ? " · Update available" : null}
            {installable === undefined ? null : ` · From\u00a0${INSTALLER_SITE[installable]}`}
          </>
        ))
      }
      control={
        <>
          {action === undefined ? null : (
            <OctantButton
              {...(action.expanded === undefined ? {} : { "aria-expanded": action.expanded })}
              aria-label={action.name}
              {...(action.description === undefined
                ? {}
                : { "aria-description": action.description })}
              {...(icon ? { size: "icon", title: action.text } : {})}
              disabled={action.disabled === true}
              onClick={action.run}
              type="button"
              variant={action.quiet === true ? "ghost" : "secondary"}
            >
              {icon ? null : action.text}
              {action.expanded === undefined ? null : action.expanded ? (
                <ChevronUp aria-hidden="true" size={16} />
              ) : (
                <ChevronDown aria-hidden="true" size={16} />
              )}
            </OctantButton>
          )}
          {switches ? (
            <OctantSwitch
              checked={!off}
              // Turned on, it is checked at once: held back then, it would drop the focus.
              disabled={off ? busy : updating || signingIn}
              label={displayName}
              onCheckedChange={(on) => {
                props.onHold();
                if (!on) props.onExpandedChange(false);
                onSetProviderEnabled(id, on);
              }}
            />
          ) : null}
        </>
      }
    >
      {signsIn && id !== undefined ? (
        <div className="first-run__connection first-run__sign-in">
          <AccountSignIn
            key={instance.version}
            disabled={busy || props.waiting !== undefined}
            instance={instance}
            onBegin={async (account) => {
              props.onHold();
              props.onFeedback();
              setOpening(true);
              try {
                return await setup.onBeginProviderAuthentication(account);
              } finally {
                setOpening(false);
              }
            }}
            onCancel={setup.onCancelProviderAuthentication}
            onComplete={setup.onCompleteProviderAuthentication}
            onSignedIn={() => void setup.onProbe(id, { quiet: true })}
            onWaitingChange={(active) => props.onWaitingChange(active ? id : undefined)}
            startRequest={signInRequests}
            withoutButton
            {...(setup.onOpenExternalUrl === undefined
              ? {}
              : { onOpenExternalUrl: setup.onOpenExternalUrl })}
          />
        </div>
      ) : null}
      {canManage && expanded && !signsIn && id !== undefined ? (
        <div className="first-run__connection">
          <ManageButton
            disabled={busy}
            name={`Check connection for ${displayName}`}
            onClick={() => {
              props.onFeedback();
              void setup.onProbe(id);
            }}
          >
            {checking ? "Checking…" : "Check connection"}
          </ManageButton>
          {canUpdate ? (
            <ManageButton
              disabled={busy}
              name={`Update CLI for ${displayName}`}
              onClick={() => {
                props.onFeedback();
                void setup.onUpdateProviderCli?.(id);
              }}
            >
              {updating ? "Updating…" : "Update CLI"}
            </ManageButton>
          ) : null}
          {settingsAction === undefined ? null : (
            <ManageButton
              name={`${settingsAction} for ${displayName}`}
              onClick={props.onOpenProviderSettings}
            >
              {settingsAction}
            </ManageButton>
          )}
        </div>
      ) : null}
      {props.feedback && !busy && setup?.message !== undefined ? (
        <p className="first-run__connection-result" role="status">
          {setup.message}
        </p>
      ) : null}
    </FirstRunRow>
  );
}

function ManageButton(props: {
  readonly name: string;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <OctantButton
      aria-label={props.name}
      disabled={props.disabled === true}
      onClick={props.onClick}
      type="button"
      variant="secondary"
    >
      {props.children}
    </OctantButton>
  );
}

const INSTALL_NOTE =
  "Install runs the maker's own installer on this computer as you, then turns the provider on. Octant cannot check the installer.";

/** How many providers show before the rest fold. */
const PROVIDERS_SHOWN = 5;

/**
 * What continuing means while provider readiness is unknown.
 *
 * Only `none-configured` and `action-required` are findings: the host reported
 * on every provider and none can answer. `checking` and `authority-unavailable`
 * are unknowns, so they say so rather than converting a missing answer into a
 * negative one the status above would contradict.
 */
function readinessCaveat(overall: FirstRunReadinessOverall, computer: string): string | undefined {
  if (overall === "checking") {
    return `Octant is still checking ${computer} for a ready provider. You can open the composer while it finishes.`;
  }
  if (overall === "authority-unavailable") {
    return "Octant cannot reach its provider registry to check which providers are ready. You can open the composer and finish setup later in Settings.";
  }
  return undefined;
}

/**
 * Keeps rows in the order given. Rows the order does not name follow in the
 * model's own order; an account that arrived for a kind takes that kind's row.
 */
function inHeldOrder(
  rows: ReadonlyArray<ProviderRow>,
  held: ReadonlyArray<string> | undefined,
): ReadonlyArray<ProviderRow> {
  if (held === undefined) return rows;
  const place = (row: ProviderRow) => {
    const own = held.indexOf(row.key);
    const index = own === -1 ? held.indexOf(kindKey(row.driverKind)) : own;
    return index === -1 ? held.length : index;
  };
  return [...rows].sort((left, right) => place(left) - place(right));
}

/**
 * The one thing first run has to get right: whether any provider on this host
 * can answer a message, and what to do when none can.
 *
 * Every status is a word, so the surface stays readable for
 * colour-blind users and under Increased Contrast. It claims nothing the host
 * has not reported: while readiness is still being checked, or while the
 * provider registry is unreachable, it names the unknown instead of saying
 * no provider can answer.
 */
export function FirstRunProviderStep(props: FirstRunProviderStepProps) {
  const { readiness, setup, onSetProviderEnabled } = props;
  const [waiting, setWaiting] = useState<ProviderInstanceId>();
  const [feedbackFor, setFeedbackFor] = useState<string>();
  const [adding, setAdding] = useState<{
    readonly preset?: NonNullable<AddProviderWizardProps["preset"]>;
  }>();
  const [readyWhenAdding, setReadyWhenAdding] = useState(false);
  const [managing, setManaging] = useState<string>();
  const [installedKind, setInstalledKind] = useState<ProviderDriverKind>();
  const computer = thisComputerName(useHostPlatform());
  const caveat = readinessCaveat(readiness.overall, computer);
  const [showAll, setShowAll] = useState(false);
  const [explained, setExplained] = useState(false);
  const explanation = useId();
  // Turning a provider on changes its row's rank. Once the person has used a
  // row, rows stay put, so the row under the pointer does not jump or fold
  // out of sight.
  const [heldOrder, setHeldOrder] = useState<ReadonlyArray<string>>();
  const ordered = inHeldOrder(
    [
      ...readiness.providers.map((account): ProviderRow => ({
        key: String(account.instanceId),
        driverKind: account.driverKind,
        displayName: account.displayName,
        label: account.label,
        installation: account.installation,
        account,
      })),
      // Without the registry nothing is known about what is set up, so no
      // kind can be called missing from it.
      ...(setup === undefined ? [] : supportedRows(setup, readiness.providers, props.scanning)),
    ],
    heldOrder,
  );
  const shown = showAll ? ordered : ordered.slice(0, PROVIDERS_SHOWN);
  const folded = ordered.length - PROVIDERS_SHOWN;
  const installs =
    props.onInstallProviderCli !== undefined &&
    shown.some(
      (row) =>
        row.installation === "not-installed" && installableDriverKind(row.driverKind) !== undefined,
    );
  const FoldIcon = showAll ? ChevronUp : ChevronDown;
  const holdRows = () => setHeldOrder(ordered.map((row) => row.key));
  const openWizard = (preset?: NonNullable<AddProviderWizardProps["preset"]>) => {
    setFeedbackFor(undefined);
    setReadyWhenAdding(readiness.overall === "ready");
    setAdding(preset === undefined ? {} : { preset });
  };

  // A kind with no account gets one from the scan that follows its install,
  // and arrives switched off unless first run enables it. The person pressed
  // Install to use it, so it is switched on when it arrives.
  useEffect(() => {
    if (installedKind === undefined) return;
    const arrived = readiness.providers.find((entry) => entry.driverKind === installedKind);
    if (arrived === undefined) return;
    setInstalledKind(undefined);
    if (arrived.state === "disabled") onSetProviderEnabled?.(arrived.instanceId, true);
  }, [installedKind, onSetProviderEnabled, readiness.providers]);

  const { discoveryNotice } = props;
  return (
    <div className="first-run__step first-run__provider-step">
      <div className="first-run__intro">
        <p>A provider runs the models that answer you. One is enough.</p>
        <OctantButton
          aria-controls={explanation}
          aria-expanded={explained}
          onClick={() => setExplained((current) => !current)}
          size="sm"
          type="button"
          variant="ghost"
        >
          How it works
        </OctantButton>
        <p className="first-run__more" hidden={!explained} id={explanation}>
          Octant runs on {computer} and talks to the AI providers you choose. If Claude Code or
          Codex is already installed, Octant enables it and you can turn it off later. Other
          detected CLIs stay off until you enable them.{" "}
          {setup === undefined ? null : (
            <OctantButton
              className="first-run__fact-action"
              variant="link"
              type="button"
              onClick={props.onOpenProviderSettings}
            >
              Provider settings
            </OctantButton>
          )}
        </p>
      </div>

      <section aria-label="Provider readiness" className="first-run__readiness">
        {/* Each row says its own state, so the verdict for the list is for
              those who do not see it. */}
        <p className="sr-only" role="status">
          {readiness.headline} {readiness.detail}
        </p>
        {ordered.length > 0 ? (
          <ul className="first-run__rows" role="list">
            {shown.map((row) => (
              <FirstRunProviderRow
                expanded={managing === row.key}
                feedback={feedbackFor === row.key}
                key={row.key}
                onExpandedChange={(expanded) => setManaging(expanded ? row.key : undefined)}
                onFeedback={() => setFeedbackFor(row.key)}
                onHold={holdRows}
                onInstalled={async () => {
                  holdRows();
                  // Look first: the scan points a provider whose saved
                  // runtime is gone at the one just installed, and turning it
                  // on is refused while its saved runtime is missing.
                  await props.onRescan();
                  if (row.account === undefined) setInstalledKind(row.driverKind);
                  else onSetProviderEnabled?.(row.account.instanceId, true);
                }}
                onOpenProviderSettings={props.onOpenProviderSettings}
                onSetUp={(type) =>
                  openWizard({
                    providerType: type,
                    displayName: suggestedProviderName(type, setup?.instances ?? []),
                    binaryPath:
                      detectedBinaryPath(type, setup?.instances ?? [], setup?.discoverySnapshot) ??
                      "",
                  })
                }
                onWaitingChange={setWaiting}
                row={row}
                setup={setup}
                waiting={waiting}
                {...(onSetProviderEnabled === undefined ? {} : { onSetProviderEnabled })}
                {...(props.onInstallProviderCli === undefined
                  ? {}
                  : { onInstallProviderCli: props.onInstallProviderCli })}
                {...(props.onStopProviderCliInstall === undefined
                  ? {}
                  : { onStopProviderCliInstall: props.onStopProviderCliInstall })}
              />
            ))}
          </ul>
        ) : null}
        <div className="first-run__under">
          {folded > 0 ? (
            <OctantButton
              aria-expanded={showAll}
              aria-label={
                showAll
                  ? "Fewer providers"
                  : `${String(folded)} more ${folded === 1 ? "provider" : "providers"}`
              }
              disabled={showAll && waiting !== undefined}
              onClick={() => setShowAll((current) => !current)}
              type="button"
              variant="ghost"
            >
              {showAll ? "Fewer" : `${String(folded)} more`}
              <FoldIcon aria-hidden="true" size={16} />
            </OctantButton>
          ) : null}
          <span className="first-run__gap" />
          <OctantButton
            disabled={setup?.busy || waiting !== undefined}
            onClick={setup === undefined ? props.onOpenProviderSettings : () => openWizard()}
            type="button"
            variant="ghost"
          >
            Set up a provider
          </OctantButton>
          <OctantButton
            disabled={props.scanning || waiting !== undefined}
            onClick={props.onRescan}
            title={props.scanning ? undefined : `Check ${computer} again`}
            type="button"
            variant="ghost"
          >
            {props.scanning ? "Checking…" : "Check again"}
          </OctantButton>
        </div>
      </section>

      {/* Stays in view over the foot however long the list is, so what an
            install does is read before the button that starts it. */}
      {caveat === undefined && discoveryNotice === undefined && !installs ? null : (
        <div className="first-run__notes">
          {discoveryNotice === undefined ? null : (
            <OctantAlert
              layout="row"
              tone={discoveryNotice.tone === "attention" ? "warning" : "neutral"}
            >
              {discoveryNotice.message}
            </OctantAlert>
          )}
          {caveat === undefined ? null : <p role="note">{caveat}</p>}
          {installs ? <p>{INSTALL_NOTE}</p> : null}
        </div>
      )}

      <OctantDialogPresence>
        {setup === undefined || adding === undefined ? null : (
          <AddProviderWizard
            {...setup}
            authentication={setup}
            providerTypes={GENERAL_PROVIDER_TYPES}
            onClose={() => {
              setAdding(undefined);
              if (!readyWhenAdding) props.onSetupClosed?.();
            }}
            {...(adding.preset === undefined ? {} : { preset: adding.preset })}
          />
        )}
      </OctantDialogPresence>
    </div>
  );
}
