import {
  ChevronDown,
  ChevronUp,
  CircleCheck,
  CircleDashed,
  LoaderCircle,
  Plus,
  RefreshCw,
  TriangleAlert,
  Unplug,
} from "../ui/icons";
import type {
  ProviderCliInstallDriverKind,
  ProviderDriverKind,
  ProviderInstance,
  ProviderInstanceId,
} from "@octant/contracts";
import { isNewerProviderRelease, supportsProviderCliUpdate } from "@octant/domain";
import { forwardRef, useEffect, useState, type ReactNode } from "react";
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
import { OctantButton } from "../ui/base/OctantButton";
import { OctantAlert } from "../ui/base/OctantAlert";
import { SettingsStateWord, type SettingsStateTone } from "../settings/primitives";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import type {
  FirstRunDiscoveryNotice,
  FirstRunProviderInstallation,
  FirstRunProviderReadiness,
  FirstRunProviderState,
  FirstRunReadinessOverall,
  FirstRunReadinessSummary,
} from "./firstRunReadinessModel";

function providerStateTone(state: FirstRunProviderState): SettingsStateTone {
  if (state === "ready") return "ok";
  if (state === "unreachable" || state === "incompatible") return "failed";
  if (
    state === "degraded" ||
    state === "no-models" ||
    state === "authentication-required" ||
    state === "credential-unavailable"
  ) {
    return "attention";
  }
  return "off";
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
  /** A provider that works needs nothing from the person, so its button is quiet. */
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
 * Mark, name, one state word and one button. What else an account can do here
 * stands in the panel its Manage opens, so the list reads as one column of
 * answers. The button is one element through every state: pressing Turn on
 * keeps the focus while the row becomes a provider to manage.
 */
function FirstRunProviderRow(props: FirstRunProviderRowProps) {
  const { row, setup, expanded } = props;
  const { displayName, account } = row;
  const [install, setInstall] = useState<InstallProgress>({ state: "idle" });
  const [signInRequests, setSignInRequests] = useState(0);
  const [opening, setOpening] = useState(false);

  const id = account?.instanceId;
  const instance: ProviderInstance | undefined = setup?.instances.find((entry) => entry.id === id);
  const tone = account === undefined ? "off" : providerStateTone(account.state);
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
    if (off) {
      const { onSetProviderEnabled } = props;
      if (onSetProviderEnabled === undefined) return undefined;
      return {
        text: "Turn on",
        name: `Turn on ${displayName}`,
        run: () => {
          props.onHold();
          onSetProviderEnabled(id, true);
        },
        disabled: busy,
      };
    }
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

  return (
    <li
      className="setrow first-run__provider first-run__provider--with-glyph"
      data-installation={row.installation}
      data-managing={(canManage && expanded && !signsIn) || undefined}
      data-state={account?.state ?? "not-set-up"}
    >
      <span aria-hidden="true" className="first-run__provider-glyph">
        <ProviderGlyph displayName={displayName} driverKind={row.driverKind} size={20} />
      </span>
      <span className="setrow-label">
        {displayName}
        {expanded && version !== undefined ? (
          <span className="first-run__version">{update ? `${version} → ${latest}` : version}</span>
        ) : null}
      </span>
      <p className="setrow-hint">
        <SettingsStateWord tone={tone}>{row.label}</SettingsStateWord>
        {update && !expanded && !signsIn ? <span> · Update available</span> : null}
        {installable === undefined ? null : (
          <>
            <span className="first-run__source-dot"> · </span>
            <span className="first-run__source">{`From\u00a0${INSTALLER_SITE[installable]}`}</span>
          </>
        )}
      </p>
      {action === undefined ? null : (
        <div className="setrow-control">
          <OctantButton
            {...(action.expanded === undefined ? {} : { "aria-expanded": action.expanded })}
            aria-label={action.name}
            {...(action.description === undefined
              ? {}
              : { "aria-description": action.description })}
            disabled={action.disabled === true}
            onClick={action.run}
            size="sm"
            type="button"
            variant={action.quiet === true ? "ghost" : "outline"}
          >
            {action.text}
            {action.expanded === undefined ? null : action.expanded ? (
              <ChevronUp aria-hidden="true" size={16} />
            ) : (
              <ChevronDown aria-hidden="true" size={16} />
            )}
          </OctantButton>
        </div>
      )}
      {installable === undefined ? null : (
        <div aria-live="polite" className="first-run__install">
          {install.state === "installing" ? (
            <p className="setrow-hint">Installing {displayName}…</p>
          ) : install.state === "failed" ? (
            <OctantAlert tone="danger">{install.message}</OctantAlert>
          ) : null}
        </div>
      )}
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
          {props.onSetProviderEnabled === undefined ? null : (
            <ManageButton
              disabled={busy}
              name={`Turn off ${displayName}`}
              onClick={() => {
                props.onHold();
                props.onExpandedChange(false);
                props.onSetProviderEnabled?.(id, false);
              }}
            >
              Turn off
            </ManageButton>
          )}
        </div>
      ) : null}
      {props.feedback && !busy && setup?.message !== undefined ? (
        <p className="first-run__connection-result setrow-hint" role="status">
          {setup.message}
        </p>
      ) : null}
    </li>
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
      size="sm"
      type="button"
      variant="outline"
    >
      {props.children}
    </OctantButton>
  );
}

const INSTALL_NOTE =
  "Install runs the maker's own installer on this computer as you, then turns the provider on. Octant cannot check the installer.";

/** How many providers show before the rest fold. */
const PROVIDERS_SHOWN = 5;

const SUMMARY_ICONS = {
  ready: CircleCheck,
  checking: LoaderCircle,
  "authority-unavailable": Unplug,
  "none-configured": CircleDashed,
  "action-required": TriangleAlert,
} as const;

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
export const FirstRunProviderStep = forwardRef<HTMLButtonElement, FirstRunProviderStepProps>(
  function FirstRunProviderStep(props, ref) {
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
    const SummaryIcon = SUMMARY_ICONS[readiness.overall];
    const caveat = readinessCaveat(readiness.overall, computer);
    const [showAll, setShowAll] = useState(false);
    // Turning a provider on changes its row's rank. Once the person has used a
    // row, rows stay put, so the row under the pointer does not jump or fold
    // out of sight.
    const [heldOrder, setHeldOrder] = useState<ReadonlyArray<string>>();
    const ordered = inHeldOrder(
      [
        ...readiness.providers.map(
          (account): ProviderRow => ({
            key: String(account.instanceId),
            driverKind: account.driverKind,
            displayName: account.displayName,
            label: account.label,
            installation: account.installation,
            account,
          }),
        ),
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
          row.installation === "not-installed" &&
          installableDriverKind(row.driverKind) !== undefined,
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

    return (
      <div className="first-run__step first-run__provider-step">
        <div className="first-run__intro">
          <p>
            {readiness.overall === "ready"
              ? "You can change these connections in Settings."
              : "A provider runs the models that answer you. One is enough."}
          </p>
          <OctantCollapsible
            chevronSize={12}
            className="setrow-more"
            summary="How providers work"
            summaryClassName="setrow-more__summary"
          >
            <p className="setrow-more__body">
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
          </OctantCollapsible>
        </div>

        {/* The verdict speaks for the whole list rather than for one provider
            in it, so it stands directly above the hairline-divided rows. */}
        <section aria-label="Provider readiness" className="first-run__readiness">
          <p className="first-run__summary" data-overall={readiness.overall} role="status">
            <SummaryIcon aria-hidden="true" className="first-run__summary-icon" size={16} />
            <span className="first-run__summary-headline">{readiness.headline}</span>
            {/* What Install does is said once, before any of its buttons: under
                each row it made three paragraphs of one list. */}
            <span className="first-run__summary-detail">
              {installs ? INSTALL_NOTE : readiness.detail}
            </span>
          </p>

          <div className="first-run__button-row" data-foldable={folded > 0 || undefined}>
            {/* The step's one filled button until a provider is ready; from
                then on Continue leads, in the dialog's footer. */}
            <OctantButton
              aria-label="Set up a provider"
              disabled={setup?.busy || waiting !== undefined}
              onClick={setup === undefined ? props.onOpenProviderSettings : () => openWizard()}
              ref={ref}
              size="sm"
              type="button"
              variant={readiness.overall === "ready" ? "outline" : "default"}
            >
              <Plus aria-hidden="true" size={16} />{" "}
              <span>
                Set up<span className="first-run__long-label"> a provider</span>
              </span>
            </OctantButton>
            {folded > 0 ? (
              <OctantButton
                aria-expanded={showAll}
                disabled={showAll && waiting !== undefined}
                aria-label={
                  showAll
                    ? "Fewer providers"
                    : `${String(folded)} more ${folded === 1 ? "provider" : "providers"}`
                }
                onClick={() => setShowAll((current) => !current)}
                size="sm"
                type="button"
                variant="ghost"
              >
                <span>
                  {showAll ? "Fewer" : `${String(folded)} more`}
                  <span className="first-run__long-label">
                    {" "}
                    {showAll || folded !== 1 ? "providers" : "provider"}
                  </span>
                </span>
                <FoldIcon aria-hidden="true" size={16} />
              </OctantButton>
            ) : null}
            <OctantButton
              className="first-run__rescan"
              aria-label={props.scanning ? "Checking…" : "Check again"}
              title={props.scanning ? undefined : `Check ${computer} again`}
              disabled={props.scanning || waiting !== undefined}
              onClick={props.onRescan}
              size="sm"
              type="button"
              variant="ghost"
            >
              <RefreshCw aria-hidden="true" size={16} />
              <span className="first-run__long-label">
                {props.scanning ? "Checking…" : "Check again"}
              </span>
            </OctantButton>
          </div>

          {ordered.length > 0 ? (
            <ul className="first-run__providers first-run__providers--flat" role="list">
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
                        detectedBinaryPath(
                          type,
                          setup?.instances ?? [],
                          setup?.discoverySnapshot,
                        ) ?? "",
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
        </section>

        {props.discoveryNotice === undefined ? null : (
          <OctantAlert
            className="first-run__notice"
            tone={props.discoveryNotice.tone === "attention" ? "warning" : "neutral"}
          >
            {props.discoveryNotice.message}
          </OctantAlert>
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
        {caveat === undefined ? null : (
          <p className="first-run__caveat" role="note">
            {caveat}
          </p>
        )}
      </div>
    );
  },
);
