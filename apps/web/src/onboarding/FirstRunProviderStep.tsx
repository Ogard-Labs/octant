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
import type { ProviderCliInstallDriverKind, ProviderInstanceId } from "@octant/contracts";
import { isNewerProviderRelease, supportsProviderCliUpdate } from "@octant/domain";
import { forwardRef, useState } from "react";
import { AccountSignIn, signsInWithOwnCli } from "../providers/AccountSignIn";
import {
  AddProviderWizard,
  GENERAL_PROVIDER_TYPES,
  type AddProviderWizardProps,
} from "../providers/wizard/AddProviderWizard";
import type { ProviderSettingsViewProps } from "../providers/ProviderSettingsView";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { ProviderGlyph } from "../providers/ProviderGlyph";
import {
  installableDriverKind,
  providerCliInstallSentence,
} from "../providers/providerCliInstallCopy";
import type { ProviderCliInstallOutcome } from "../providers/providerCliInstallRequests";
import { thisComputerName, useHostPlatform } from "../platform";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import type {
  FirstRunDiscoveryNotice,
  FirstRunProviderReadiness,
  FirstRunProviderState,
  FirstRunReadinessOverall,
  FirstRunReadinessSummary,
} from "./firstRunReadinessModel";

function providerStateTone(state: FirstRunProviderState): "ok" | "warn" | "danger" | undefined {
  if (state === "ready") return "ok";
  if (state === "unreachable" || state === "incompatible") return "danger";
  if (
    state === "degraded" ||
    state === "no-models" ||
    state === "authentication-required" ||
    state === "credential-unavailable"
  ) {
    return "warn";
  }
  return undefined;
}

// The host owns authentication and credential repair. The link opens the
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
   * arrives switched off, so this switch is how those get turned on here.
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

/** Install on a "Not installed" Claude Code or Codex row, with Stop while it runs. */
function InstallRuntime(props: {
  readonly provider: FirstRunProviderReadiness;
  readonly driverKind: ProviderCliInstallDriverKind;
  readonly onInstall: (
    driverKind: ProviderCliInstallDriverKind,
  ) => Promise<ProviderCliInstallOutcome>;
  readonly onStop: ((driverKind: ProviderCliInstallDriverKind) => Promise<void>) | undefined;
  readonly onInstalled: () => Promise<void>;
}) {
  const { provider, driverKind } = props;
  const [installing, setInstalling] = useState(false);
  const [failure, setFailure] = useState<string>();
  const install = async () => {
    setInstalling(true);
    setFailure(undefined);
    try {
      const outcome = await props.onInstall(driverKind);
      if (outcome.status === "failed") setFailure(outcome.message);
      else await props.onInstalled();
    } finally {
      setInstalling(false);
    }
  };
  return (
    <div className="first-run__install">
      <p className="setrow-hint">{providerCliInstallSentence(driverKind, provider.displayName)}</p>
      {installing ? (
        <OctantButton
          onClick={() => void props.onStop?.(driverKind)}
          size="sm"
          type="button"
          variant="outline"
        >
          Stop
        </OctantButton>
      ) : (
        <OctantButton onClick={() => void install()} size="sm" type="button" variant="outline">
          {failure === undefined ? `Install ${provider.displayName}` : "Try again"}
        </OctantButton>
      )}
      <div aria-live="polite">
        {installing ? (
          <p className="setrow-hint">Installing {provider.displayName}…</p>
        ) : failure === undefined ? null : (
          <OctantAlert tone="warning">{failure}</OctantAlert>
        )}
      </div>
    </div>
  );
}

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
 * model's own order.
 */
function inHeldOrder(
  providers: ReadonlyArray<FirstRunProviderReadiness>,
  held: ReadonlyArray<string> | undefined,
): ReadonlyArray<FirstRunProviderReadiness> {
  if (held === undefined) return providers;
  const place = (provider: FirstRunProviderReadiness) => {
    const index = held.indexOf(String(provider.instanceId));
    return index === -1 ? held.length : index;
  };
  return [...providers].sort((left, right) => place(left) - place(right));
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
    const { readiness, setup } = props;
    const [waiting, setWaiting] = useState<ProviderInstanceId>();
    const [feedbackFor, setFeedbackFor] = useState<ProviderInstanceId>();
    const [adding, setAdding] = useState(false);
    const [readyWhenAdding, setReadyWhenAdding] = useState(false);
    const [managing, setManaging] = useState<ProviderInstanceId>();
    const computer = thisComputerName(useHostPlatform());
    const SummaryIcon = SUMMARY_ICONS[readiness.overall];
    const caveat = readinessCaveat(readiness.overall, computer);
    const [showAll, setShowAll] = useState(false);
    // A switch changes its row's rank. Once the person has used one, rows stay
    // put, so the row under the pointer does not jump or fold out of sight.
    const [heldOrder, setHeldOrder] = useState<ReadonlyArray<string>>();
    const ordered = inHeldOrder(readiness.providers, heldOrder);
    const shown = showAll ? ordered : ordered.slice(0, PROVIDERS_SHOWN);
    const folded = ordered.length - PROVIDERS_SHOWN;
    const FoldIcon = showAll ? ChevronUp : ChevronDown;

    return (
      <div className="first-run__step first-run__provider-step">
        <div className="first-run__intro">
          <p>
            {readiness.overall === "ready"
              ? "You can change these connections in Settings."
              : "Set up a provider to send messages, or choose Skip setup to write a draft."}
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
            <span className="first-run__summary-detail">{readiness.detail}</span>
          </p>

          <div className="first-run__button-row" data-foldable={folded > 0 || undefined}>
            <OctantButton
              aria-label="Set up a provider"
              disabled={setup?.busy || waiting !== undefined}
              onClick={
                setup === undefined
                  ? props.onOpenProviderSettings
                  : () => {
                      setFeedbackFor(undefined);
                      setReadyWhenAdding(props.readiness.overall === "ready");
                      setAdding(true);
                    }
              }
              ref={ref}
              size="sm"
              type="button"
              variant="outline"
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
              {shown.map((provider) => {
                const tone = providerStateTone(provider.state);
                const id = provider.instanceId;
                const account = setup?.instances.find((instance) => instance.id === id);
                const canManage =
                  setup !== undefined &&
                  account?.enabled === true &&
                  provider.installation !== "not-installed";
                const signIn =
                  canManage &&
                  (provider.state === "authentication-required" || waiting === id) &&
                  signsInWithOwnCli(account);
                const settingsAction = signIn ? undefined : SETTINGS_ACTIONS[provider.state];
                const expanded = managing === id;
                const checking = setup?.probingIds.has(id) === true;
                const updating = setup?.updatingIds?.has(id) === true;
                const busy = checking || updating || setup?.busy === true || waiting === id;
                const version = setup?.observedByInstance.get(id)?.detectedVersion;
                const latest = setup?.latestVersions?.get(id);
                const canUpdate =
                  canManage &&
                  setup.onUpdateProviderCli !== undefined &&
                  supportsProviderCliUpdate(account.driverKind);
                const update =
                  canUpdate &&
                  latest !== undefined &&
                  version !== undefined &&
                  isNewerProviderRelease(latest, version);
                const holdRows = () => setHeldOrder(ordered.map((row) => String(row.instanceId)));
                const manage = canManage ? (
                  <OctantButton
                    aria-expanded={expanded}
                    aria-label={`Manage ${provider.displayName}`}
                    className="first-run__manage"
                    onClick={() => {
                      holdRows();
                      setManaging(expanded ? undefined : id);
                    }}
                    type="button"
                    variant="ghost"
                    size="sm"
                  >
                    Manage
                    {expanded ? (
                      <ChevronUp aria-hidden="true" size={16} />
                    ) : (
                      <ChevronDown aria-hidden="true" size={16} />
                    )}
                  </OctantButton>
                ) : null;
                const installable =
                  provider.installation === "not-installed"
                    ? installableDriverKind(provider.driverKind)
                    : undefined;
                return (
                  <li
                    className="setrow first-run__provider first-run__provider--with-glyph"
                    data-managing={expanded || undefined}
                    data-installation={provider.installation}
                    data-state={provider.state}
                    key={String(provider.instanceId)}
                  >
                    <span aria-hidden="true" className="first-run__provider-glyph">
                      <ProviderGlyph
                        displayName={provider.displayName}
                        driverKind={provider.driverKind}
                        size={20}
                      />
                    </span>
                    <span className="setrow-label">
                      {provider.displayName}
                      {expanded && version !== undefined ? (
                        <span className="first-run__version">
                          {update ? `${version} → ${latest}` : version}
                        </span>
                      ) : null}
                    </span>
                    <p className="setrow-hint">
                      <span
                        className="prov-state"
                        {...(tone === undefined ? {} : { "data-tone": tone })}
                      >
                        {provider.label}
                      </span>
                      {update && !expanded && !signIn ? <span> · Update available</span> : null}
                      {signIn ? null : manage}
                      {settingsAction === undefined ? null : (
                        <>
                          {" "}
                          <OctantButton
                            aria-label={`${settingsAction} for ${provider.displayName}`}
                            className="first-run__fact-action"
                            onClick={props.onOpenProviderSettings}
                            type="button"
                            variant="link"
                          >
                            {settingsAction}
                          </OctantButton>
                        </>
                      )}
                    </p>
                    {signIn ? (
                      <div className="first-run__connection first-run__sign-in">
                        <AccountSignIn
                          disabled={busy || waiting !== undefined}
                          onWaitingChange={(active) => setWaiting(active ? id : undefined)}
                          displayName={provider.displayName}
                          instanceId={id}
                          onBegin={(instanceId) => {
                            holdRows();
                            setFeedbackFor(id);
                            return setup.onBeginProviderAuthentication(instanceId);
                          }}
                          onComplete={setup.onCompleteProviderAuthentication}
                          onCancel={setup.onCancelProviderAuthentication}
                          onSignedIn={() => void setup.onProbe(id, { quiet: true })}
                          {...(setup.onOpenExternalUrl === undefined
                            ? {}
                            : { onOpenExternalUrl: setup.onOpenExternalUrl })}
                        />
                        {manage}
                      </div>
                    ) : null}
                    {canManage && expanded ? (
                      <div className="first-run__connection">
                        <OctantButton
                          aria-label={`Check connection for ${provider.displayName}`}
                          disabled={busy}
                          onClick={() => {
                            setFeedbackFor(id);
                            void setup.onProbe(id);
                          }}
                          size="sm"
                          type="button"
                          variant="outline"
                        >
                          {checking ? "Checking…" : "Check connection"}
                        </OctantButton>
                        {canUpdate ? (
                          <OctantButton
                            aria-label={`Update CLI for ${provider.displayName}`}
                            disabled={busy}
                            onClick={() => {
                              setFeedbackFor(id);
                              void setup.onUpdateProviderCli?.(id);
                            }}
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            {updating ? "Updating…" : "Update CLI"}
                          </OctantButton>
                        ) : null}
                      </div>
                    ) : null}
                    {feedbackFor === id && !busy && setup?.message !== undefined ? (
                      <p className="first-run__connection-result setrow-hint" role="status">
                        {setup.message}
                      </p>
                    ) : null}
                    {installable === undefined ||
                    props.onInstallProviderCli === undefined ? null : (
                      <InstallRuntime
                        driverKind={installable}
                        onInstall={props.onInstallProviderCli}
                        onInstalled={async () => {
                          setHeldOrder(ordered.map((row) => String(row.instanceId)));
                          // Look first: the scan points a provider whose saved
                          // runtime is gone at the one just installed, and the
                          // switch is refused while its saved runtime is missing.
                          await props.onRescan();
                          props.onSetProviderEnabled?.(provider.instanceId, true);
                        }}
                        onStop={props.onStopProviderCliInstall}
                        provider={provider}
                      />
                    )}
                    {props.onSetProviderEnabled === undefined ||
                    (provider.state === "disabled" &&
                      provider.installation === "not-installed") ? null : (
                      <div className="setrow-control">
                        <OctantSwitch
                          checked={provider.state !== "disabled"}
                          disabled={busy}
                          label={`Enable ${provider.displayName}, ${provider.label}`}
                          onCheckedChange={(enabled) => {
                            holdRows();
                            props.onSetProviderEnabled?.(provider.instanceId, enabled);
                          }}
                        />
                      </div>
                    )}
                  </li>
                );
              })}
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
          {setup === undefined || !adding ? null : (
            <AddProviderWizard
              {...setup}
              authentication={setup}
              providerTypes={GENERAL_PROVIDER_TYPES}
              onClose={() => {
                setAdding(false);
                if (!readyWhenAdding) props.onSetupClosed?.();
              }}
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
