import {
  FirstRunComputerUse,
  FirstTaskCapabilities,
  type FirstTaskCapabilitiesProps,
} from "./FirstTaskCapabilities";
import type { ShellSettings } from "@octant/contracts/shell";
import type { PermissionMode } from "@octant/contracts/providers";
import type { ProviderInstanceId, ProviderModelId } from "@octant/contracts";
import type { ProjectId } from "@octant/contracts/projects";
import type { ModelPickerSelection, PickerGroup } from "@octant/domain";
import { ArrowLeft, ArrowRight, Check } from "../ui/icons";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useHostPlatform } from "../platform";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantDialog } from "../ui/base/OctantDialog";
import { useDataFolderMove, type DataFolderBridge } from "../settings/DataFolderSettings";
import {
  projectsForMode,
  resolveFirstRunHandoff,
  type FirstRunHandoffProject,
  type FirstRunHandoffSetupTarget,
  type FirstRunTaskMode,
} from "./firstRunHandoffModel";
import { FirstRunModeStep } from "./FirstRunModeStep";
import { FirstRunModelStep } from "./FirstRunModelStep";
import { FirstRunProjectStep, type FirstRunProviderFolderScan } from "./FirstRunProjectStep";
import { FirstRunProviderStep, type FirstRunProviderSetup } from "./FirstRunProviderStep";
import type { ProviderClient } from "@octant/client-runtime/provider-client";
import type { ProviderCliInstallDriverKind } from "@octant/contracts";
import {
  installProviderCli,
  stopProviderCliInstall,
} from "../providers/providerCliInstallRequests";
import { FirstRunSessionImport } from "./FirstRunSessionImport";
import type { FirstRunSessionImportClient } from "./firstRunSessionImportClient";
import { FirstRunReadinessStep } from "./FirstRunReadinessStep";
import { FirstRunConnect, type FirstRunConnectProps } from "./FirstRunConnect";
import { FirstRunDataFolder } from "./FirstRunDataFolder";
import { FirstRunAppearance, type FirstRunAppearanceProps } from "./FirstRunAppearance";
import {
  FirstRunCapabilityChecks,
  type FirstRunCapabilityChecksProps,
} from "./FirstRunCapabilityChecks";
import type { FirstRunDiscoveryNotice, FirstRunReadinessSummary } from "./firstRunReadinessModel";
import { buildFirstRunSteps, FIRST_RUN_STEP_IDS, type FirstRunStepId } from "./firstRunStepModel";
import type { FirstRunOnboardingController } from "./useFirstRunOnboardingController";
// The blocks this surface is built from — the section object, the group, the
// row — are defined in this sheet, and it ships with Settings, a lazy route
// first run never reaches. Without it the same class names picked up the
// design system's older reading of them, so a first-run row and a Settings row
// were two different objects wearing one name. First run is itself lazy, so
// nothing else pays for the import.
import "../styles/settings.css";
import "./first-run.css";

export interface FirstRunModelChoice {
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
}

const STEP_HEADING: Record<FirstRunStepId, string> = {
  providers: "Choose your providers",
  project: "Choose a project folder",
  model: "Pick a starting model",
  mode: "Set the default mode",
};

export interface FirstRunOnboardingProps {
  readonly appearance?: Omit<FirstRunAppearanceProps, "track">;
  readonly checks?: Pick<FirstRunCapabilityChecksProps, "projectTerminalClient" | "hostBridge">;
  /** The desktop's data folder requests; absent where this window cannot move the data. */
  readonly dataFolder?: DataFolderBridge | undefined;
  /** Signing this computer in to Octant Connect; shown only where this window may. */
  readonly connect?: Omit<FirstRunConnectProps, "track">;
  readonly capabilities?: Omit<FirstTaskCapabilitiesProps, "browser" | "onDismiss">;
  readonly controller: FirstRunOnboardingController;
  readonly readiness: FirstRunReadinessSummary;
  readonly discoveryNotice?: FirstRunDiscoveryNotice;
  readonly onOpenProviderSettings: () => void;
  /** Resolves once the scan has answered. */
  readonly onRescan: () => Promise<unknown>;
  readonly scanning: boolean;
  /**
   * Turn a discovered provider on or off without leaving the wizard.
   *
   * The promise is the answer landing on the host: first run waits for it
   * before recording its outcome, the same as every other answer here.
   */
  readonly onSetProviderEnabled?: (
    instanceId: ProviderInstanceId,
    enabled: boolean,
  ) => Promise<boolean>;
  readonly providerSetup?: FirstRunProviderSetup | undefined;
  /** Lets a missing runtime be installed from its row. */
  readonly providerClient?: ProviderClient | undefined;

  /** Whether Work is offered. Code is always available. */
  readonly workEnabled: boolean;
  readonly workModelGroups: ReadonlyArray<PickerGroup>;
  readonly codeModelGroups: ReadonlyArray<PickerGroup>;
  /** The model a new task in each mode starts with today, when one was chosen. */
  readonly workModel?: FirstRunModelChoice | undefined;
  readonly codeModel?: FirstRunModelChoice | undefined;
  readonly onSelectModel: (
    mode: FirstRunTaskMode,
    selection: ModelPickerSelection,
  ) => Promise<boolean>;
  /** Whether this provider has a reviewer of its own, so Auto applies to it. */
  readonly autoSupportedFor?: (providerInstanceId: ProviderInstanceId) => boolean;
  /** Records the mode new threads start in. Absent hides the step's answer. */
  readonly onSetDefaultMode?: (mode: PermissionMode) => Promise<boolean>;
  /**
   * Records whether Octant may check for updates on its own. Absent hides the
   * question: the window cannot update the app it shows.
   */
  readonly onSetUpdateChecks?: ((allowed: boolean) => Promise<boolean>) | undefined;

  readonly projects: ReadonlyArray<FirstRunHandoffProject>;
  /** Optional host-side read-only scan of folders local providers already used. */
  readonly providerFolderScan?: FirstRunProviderFolderScan | undefined;
  /**
   * Optional, local window only, and absent under Strict: lists and imports
   * the provider sessions the chosen Code Project already has. Absent hides
   * the step.
   */
  readonly sessionImport?: FirstRunSessionImportClient | undefined;
  /** Open the Project create surface — the same Choose a folder flow the shell uses. */
  readonly onCreateProject: (mode: FirstRunTaskMode) => void;
  /** Whether New thread offers No project here, so setup can end without a folder. */
  readonly offersNoProject?: boolean;
  /**
   * Open the new-task composer for this Project, or with No project when it is
   * absent. It creates no thread by itself. A prompt only comes with a Project.
   */
  readonly onStartThread: (input: {
    readonly mode: FirstRunTaskMode;
    readonly projectId: ProjectId | undefined;
    readonly prompt?: string;
  }) => void;
}

/**
 * Octant's first-run surface.
 *
 * It exists to get a new user from a clean launch to a real task without a
 * hidden prerequisite. Up to four setup steps — providers, a Project folder, a
 * model, the mode new threads start in — then a readiness view that reports provider, Project, and a
 * mode-valid model separately, and one primary action, Start a thread, that
 * opens the new-thread composer in that Project, or with No project where that
 * is offered and no folder was chosen. Every step can be walked past; the
 * handoff does not invent readiness they skipped.
 *
 * Answers are recorded as they are made, so quitting mid-way keeps what was
 * already chosen; only the first-run *outcome* is recorded at the end.
 * Dismissing the dialog records the same durable "skipped" outcome as the
 * button, so first run never silently repeats.
 *
 * Sending the user to provider settings or Project create conceals this
 * surface without answering. Closing that destination returns to the same
 * draft, because a modal left open over the destination traps focus, and
 * recording skip would hide first run from someone who simply backed out.
 */
export function FirstRunOnboarding(props: FirstRunOnboardingProps) {
  const providerClient = props.providerClient;
  const titleId = useId();
  const [capabilitiesDismissed, setCapabilitiesDismissed] = useState(false);
  const hostPlatform = useHostPlatform();
  const { controller } = props;
  const [step, setStep] = useState<FirstRunStepId>("providers");
  const [passedSteps, setPassedSteps] = useState<ReadonlySet<FirstRunStepId>>(() => new Set());
  const [chosenMode, setChosenMode] = useState<PermissionMode>();
  const [modeRecorded, setModeRecorded] = useState(false);
  const [modeRefused, setModeRefused] = useState(false);
  // Off until the person answers: first run is where the question is asked,
  // so nothing earlier can have turned checks on.
  const [updateChecksAllowed, setUpdateChecksAllowed] = useState(false);
  const [handoffOpen, setHandoffOpen] = useState(
    props.capabilities?.computerUse?.setupPending === true,
  );
  const dataFolderMove = useDataFolderMove(props.dataFolder, controller.visible);
  const [dataFolderOpen, setDataFolderOpen] = useState(false);
  const [dataFolderAnswered, setDataFolderAnswered] = useState(false);
  const [chosenProjectId, setChosenProjectId] = useState<ProjectId>();
  const [firstTask, setFirstTask] = useState<{
    readonly project: FirstRunHandoffProject;
    readonly prompt: string;
  }>();
  const [knownProjects, setKnownProjects] = useState(props.projects);
  const [resolving, setResolving] = useState(false);
  const [importingProjects, setImportingProjects] = useState(false);
  const unsettledWrites = useRef<Array<Promise<boolean>>>([]);
  const answerLost = useRef(false);
  const [answerRefused, setAnswerRefused] = useState(false);
  // Focusing the action below a long provider list scrolls the step title out
  // of view on open. Start at the heading; Tab still reaches the step's controls.
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const blocked = controller.blockedMessage !== undefined;

  // People pick a folder. An existing Project keeps its original binding
  // and model defaults, while a newly added folder uses the usual engine.
  const folders = [
    ...projectsForMode(props.projects, "code"),
    ...(props.workEnabled ? projectsForMode(props.projects, "work") : []),
  ];
  const selectedFolder = folders.find((project) => project.id === chosenProjectId) ?? folders[0];
  const mode: FirstRunTaskMode = selectedFolder?.type === "work" ? "work" : "code";

  // A folder chosen through Project create arrives as a new Project while this
  // surface is concealed. It is the folder the user just picked, so it becomes
  // the first task's Project rather than whichever one happens to be listed
  // first.
  if (knownProjects !== props.projects) {
    setKnownProjects(props.projects);
    const known = new Set(knownProjects.map((project) => String(project.id)));
    const added = projectsForMode(props.projects, "code").find(
      (project) => !known.has(String(project.id)),
    );
    if (added !== undefined) setChosenProjectId(added.id);
  }

  // A move relaunches Octant before first run is answered, and the folder it
  // copied from stays on disk until Settings moves it to the Trash. While it is
  // there, reopen where the move was made, as pending Computer use setup does,
  // rather than walking the steps again. Only the desktop's first answer
  // counts, and only before the person has left the first step: an answer that
  // lands later must not pull them back.
  if (!dataFolderAnswered && dataFolderMove.state !== undefined) {
    setDataFolderAnswered(true);
    if (
      dataFolderMove.state.status === "available" &&
      dataFolderMove.state.previous !== undefined &&
      step === "providers" &&
      passedSteps.size === 0
    ) {
      setHandoffOpen(true);
      setDataFolderOpen(true);
    }
  }

  const busy = controller.submitting !== undefined || resolving;
  const modeGroups = mode === "work" ? props.workModelGroups : props.codeModelGroups;
  const modeModel = mode === "work" ? props.workModel : props.codeModel;
  const handoff = useMemo(
    () =>
      resolveFirstRunHandoff({
        mode,
        providerOverall: props.readiness.overall,
        providerHeadline: props.readiness.headline,
        projects: props.projects,
        preferredProjectId: chosenProjectId,
        offersNoProject: props.offersNoProject,
        groups: modeGroups,
        ...(modeModel === undefined ? {} : { preferredDefault: modeModel }),
      }),
    [
      mode,
      modeGroups,
      modeModel,
      chosenProjectId,
      props.offersNoProject,
      props.projects,
      props.readiness.headline,
      props.readiness.overall,
    ],
  );

  const prompt =
    firstTask &&
    firstTask.project.id === handoff.project?.id &&
    firstTask.project.bindingRevisionId === handoff.project.bindingRevisionId
      ? firstTask.prompt
      : undefined;

  // The rail and the suggestions stay interactive while the host saves the
  // final answer. Honour the selection that is still visible when it lands.
  const currentDraft = useRef<Parameters<FirstRunOnboardingProps["onStartThread"]>[0] | undefined>(
    undefined,
  );
  useLayoutEffect(() => {
    currentDraft.current =
      handoffOpen && handoff.primary.kind === "start-thread"
        ? {
            mode,
            projectId: handoff.primary.projectId,
            ...(prompt === undefined ? {} : { prompt }),
          }
        : undefined;
    return () => {
      currentDraft.current = undefined;
    };
  }, [handoffOpen, handoff.primary, mode, prompt]);

  // A rescan or a trip to Settings can withdraw the last usable model while
  // its step is open. Return to the workspace choice without writing a default.
  if (step === "model" && handoff.model === undefined) setStep("project");

  // The dialog is one scroller shared by every step, so a step opened after a
  // long one started scrolled past its own header.
  useLayoutEffect(() => {
    body.current?.scrollTo?.({ top: 0, behavior: "instant" });
  }, [step, handoffOpen]);

  const selectedModel =
    modeModel !== undefined &&
    modeModel.providerInstanceId === handoff.model?.providerInstanceId &&
    modeModel.modelId === handoff.model.modelId
      ? modeModel
      : undefined;
  const steps = buildFirstRunSteps({
    current: handoffOpen ? undefined : step,
    passed: passedSteps,
    hostPlatform,
    providersReady: props.readiness.overall === "ready",
    projectReady: handoff.project !== undefined,
    modelAvailable: handoff.model !== undefined,
    modelChosen: selectedModel !== undefined,
    modeChosen: modeRecorded && !modeRefused,
  });
  const currentStepIndex = Math.max(
    0,
    steps.findIndex((descriptor) => descriptor.id === step),
  );

  // Enabling a provider is an answer like any other, so first run waits for
  // it before recording its outcome; a discarded promise let the wizard close
  // against a host that had not accepted the choice yet.
  function setProviderEnabled(instanceId: ProviderInstanceId, enabled: boolean): void {
    const write = props.onSetProviderEnabled;
    if (write === undefined) return;
    track(write(instanceId, enabled));
  }

  /**
   * Collect a setup write so the outcome can be withheld if it does not land.
   *
   * Deliberately not held in render state: a write that disabled the buttons
   * would swallow a click made in the same gesture as the answer.
   */
  function track(write: Promise<boolean>): void {
    setAnswerRefused(false);
    unsettledWrites.current.push(write.catch(() => false));
  }

  /**
   * Wait for every answer written since the last attempt, and report whether
   * all of them landed.
   *
   * The list is drained whether or not they did, so a user who answers again
   * after a conflict is not held by the write the conflict discarded. What a
   * rejection leaves behind is the refusal itself: only the footer is disabled
   * while this runs, so an answer given during the wait appends its write
   * afterwards, and clicking again without answering again must not read the
   * emptied list as consent until the user has been told (`resolveWith` does
   * that, once).
   */
  async function settleWrites(): Promise<boolean> {
    let settled = false;
    let landed = true;
    while (unsettledWrites.current.length > 0) {
      const writes = unsettledWrites.current;
      unsettledWrites.current = [];
      settled = true;
      const results = await Promise.all(writes);
      landed = landed && results.every((accepted) => accepted);
    }
    if (settled) answerLost.current = !landed;
    return !answerLost.current;
  }

  // The provider new tasks start with decides whether Auto applies: the one
  // chosen in the model step, else the first that offers a model.
  const modeProviderId = handoff.model?.providerInstanceId;
  const group = modeGroups.find((candidate) => candidate.instance.id === modeProviderId);
  const toolSupport = group?.verifiedToolModelIds?.some(
    (id) => String(id) === String(handoff.model?.modelId),
  )
    ? "supported"
    : group?.appManagedTools === "unavailable"
      ? "unknown"
      : (group?.appManagedTools ?? "unknown");
  const autoSupported =
    modeProviderId !== undefined && props.autoSupportedFor?.(modeProviderId) === true;
  const permissionMode: PermissionMode = chosenMode ?? (autoSupported ? "auto" : "ask-first");

  /** The pre-selected mode is an answer too, so leaving the step records it. */
  function recordMode(mode: PermissionMode) {
    const write = props.onSetDefaultMode;
    if (write === undefined) return;
    setModeRecorded(true);
    setModeRefused(false);
    const landed = write(mode).catch(() => false);
    void landed.then((accepted) => setModeRefused(!accepted));
    track(landed);
  }

  function goTo(target: FirstRunStepId) {
    if (importingProjects) return;
    setFirstTask(undefined);
    if (step === "mode" && !modeRecorded) recordMode(permissionMode);
    // Going back, or opening a step from the readiness view, moves past nothing.
    if (!handoffOpen && FIRST_RUN_STEP_IDS.indexOf(target) > FIRST_RUN_STEP_IDS.indexOf(step)) {
      markPassed(step);
    }
    setHandoffOpen(false);
    setStep(target);
  }

  function markPassed(passed: FirstRunStepId) {
    setPassedSteps((current) => new Set(current).add(passed));
  }

  // The outcome is recorded last, and only once every answer has been
  // accepted. A rejected write is recovered by reloading the host, which
  // leaves the surface able to record an outcome against state that never
  // took the answer — and because the outcome is durable, the user would
  // never be asked again. So the first press that meets a rejected answer says
  // so and records nothing; the user may answer again or press once more to go
  // on without it. Refusing every press silently left Skip setup dead for as
  // long as the host kept refusing, with no way out and no reason given.
  function finish() {
    if (importingProjects) return;
    if (!handoffOpen) {
      setHandoffOpen(true);
      return;
    }
    const primary = handoff.primary;
    if (primary.kind === "setup") {
      openSetup(primary.target);
      return;
    }
    void resolveWith(() => {
      const draft = currentDraft.current;
      // Asked for on its own: with No project the ids match without a draft.
      if (draft === undefined) return;
      if (draft.projectId !== primary.projectId || draft.mode !== mode) return;
      controller.complete();
      props.onStartThread(draft);
    });
  }

  function skip() {
    if (importingProjects) return;
    void resolveWith(controller.skip);
  }

  async function resolveWith(record: () => void) {
    if (resolving) return;
    setResolving(true);
    const accepted = await settleWrites();
    setResolving(false);
    if (!accepted) {
      // Said once, then let go: the host already reloaded past the refused
      // answer, so what this surface shows is what it holds, and a button that
      // refuses again with no reason is a dead end. The next press is the
      // user choosing to go on without that answer.
      answerLost.current = false;
      setAnswerRefused(true);
      return;
    }
    record();
  }

  function openSetup(target: FirstRunHandoffSetupTarget) {
    if (target === "providers") {
      props.onOpenProviderSettings();
      return;
    }
    props.onCreateProject("code");
  }

  // Setting up a provider is the providers step's answer: coming back from it
  // continues at the next step rather than on the one that sent the person away.
  function continuePastProviders() {
    if (handoffOpen || step !== "providers") return;
    markPassed("providers");
    setStep("project");
  }

  function leaveForProviderSettings() {
    openSetup("providers");
    continuePastProviders();
  }

  const back = steps[currentStepIndex - 1]?.id;
  const forward = steps[currentStepIndex + 1]?.id;
  // Your first thread is the last step, counted with the others.
  const stepCount = steps.length + 1;

  function openHandoff() {
    if (importingProjects) return;
    if (!handoffOpen) {
      if (step === "mode" && !modeRecorded) recordMode(permissionMode);
      markPassed(step);
    }
    setHandoffOpen(true);
  }

  return (
    <OctantDialog
      className="first-run"
      initialFocus={stepHeading}
      label="Welcome to Octant"
      labelledBy={titleId}
      onClose={skip}
      open={controller.visible}
    >
      <div className="first-run__body" data-handoff={handoffOpen || undefined} ref={body}>
        <nav aria-label="Setup steps" className="first-run__rail">
          <h2 className="first-run__title" id={titleId} aria-label="Welcome to Octant">
            <svg aria-hidden="true" focusable="false" viewBox="0 0 100 100" width={34} height={34}>
              <use href="./icons.svg#aperture" />
            </svg>
            <span>
              <span className="first-run__welcome">Welcome to </span>Octant
            </span>
          </h2>
          <ol className="first-run__rail-list">
            {steps.map((descriptor, index) => (
              <li key={descriptor.id}>
                <OctantButton
                  aria-current={descriptor.progress === "current" ? "step" : undefined}
                  className="first-run__rail-step"
                  data-progress={descriptor.progress}
                  disabled={importingProjects}
                  onClick={() => goTo(descriptor.id)}
                  type="button"
                  variant={descriptor.progress === "current" ? "secondary" : "ghost"}
                >
                  <span className="first-run__rail-marker" aria-hidden>
                    {descriptor.progress === "completed" ? (
                      <Check size={12} weight="fill" />
                    ) : (
                      String(index + 1)
                    )}
                  </span>
                  <span className="first-run__rail-title">{descriptor.title}</span>
                  <span className="sr-only">{descriptor.summary}</span>
                  {descriptor.progress === "completed" ? (
                    <span className="sr-only">Configured</span>
                  ) : null}
                </OctantButton>
              </li>
            ))}
            <li>
              <OctantButton
                aria-current={handoffOpen ? "step" : undefined}
                className="first-run__rail-step"
                data-progress={handoffOpen ? "current" : "pending"}
                disabled={importingProjects}
                onClick={openHandoff}
                type="button"
                variant={handoffOpen ? "secondary" : "ghost"}
              >
                <span className="first-run__rail-marker" aria-hidden>
                  {String(stepCount)}
                </span>
                <span className="first-run__rail-title">First thread</span>
                <span className="sr-only">What your first thread starts with.</span>
              </OctantButton>
            </li>
          </ol>
          <svg
            className="first-run__landscape"
            viewBox="0 0 240 208"
            preserveAspectRatio="none"
            fill="none"
            stroke="currentColor"
            aria-hidden="true"
            focusable="false"
          >
            {Array.from({ length: 18 }, (_, i) => (
              <path
                key={i}
                d={`M-8 ${68 + i * 8} C80 ${-36 + i * 11} 112 ${174 - i * 3} 248 ${24 + i * 9}`}
              />
            ))}
          </svg>
        </nav>

        <div className="first-run__panel">
          <header className="first-run__step-header">
            <h3 className="first-run__step-title" ref={stepHeading} tabIndex={-1}>
              {handoffOpen ? "Your first thread" : STEP_HEADING[step]}
            </h3>
            <span className="first-run__step-count">
              Step {String(handoffOpen ? stepCount : currentStepIndex + 1)} of {String(stepCount)}
            </span>
          </header>
          {handoffOpen ? (
            <FirstRunReadinessStep
              options={
                <>
                  {props.appearance && <FirstRunAppearance {...props.appearance} track={track} />}
                  {props.checks && (
                    <FirstRunCapabilityChecks
                      {...props.checks}
                      handoff={handoff}
                      bindingRevisionId={handoff.project?.bindingRevisionId}
                      gitRemoteObserved={handoff.project?.gitRemoteObserved}
                      modelSupportsTools={
                        toolSupport === "unknown" ? undefined : toolSupport === "supported"
                      }
                    />
                  )}
                </>
              }
              prompt={prompt}
              onChoosePrompt={(prompt) =>
                setFirstTask(
                  prompt && handoff.project ? { project: handoff.project, prompt } : undefined,
                )
              }
              computerUse={
                props.capabilities === undefined ? null : (
                  <FirstRunComputerUse
                    {...props.capabilities}
                    {...(props.capabilities.onSettingsChange === undefined
                      ? {}
                      : {
                          onSettingsChange: (patch: Partial<ShellSettings>) => {
                            const write = Promise.resolve()
                              .then(() => props.capabilities?.onSettingsChange?.(patch))
                              .then((saved) => saved === true);
                            track(write);
                            return write;
                          },
                        })}
                  />
                )
              }
              {...(mode !== "code" ||
              handoff.project === undefined ||
              props.sessionImport === undefined
                ? {}
                : {
                    sessionImport: (
                      <FirstRunSessionImport
                        client={props.sessionImport}
                        // Another Project is another listing, bound afresh.
                        key={String(handoff.project.id)}
                        onBusyChange={setImportingProjects}
                        project={handoff.project}
                      />
                    ),
                  })}
              connect={
                props.connect === undefined ? null : (
                  <FirstRunConnect {...props.connect} track={track} />
                )
              }
              dataFolder={
                <FirstRunDataFolder
                  move={dataFolderMove}
                  onOpenChange={setDataFolderOpen}
                  open={dataFolderOpen}
                />
              }
              handoff={handoff}
              onSetup={openSetup}
              updateChecks={
                props.onSetUpdateChecks === undefined
                  ? undefined
                  : {
                      allowed: updateChecksAllowed,
                      onChange: (allowed) => {
                        setUpdateChecksAllowed(allowed);
                        const write = props.onSetUpdateChecks;
                        if (write !== undefined) track(write(allowed));
                      },
                    }
              }
            >
              {capabilitiesDismissed || props.capabilities === undefined ? null : (
                <FirstTaskCapabilities
                  {...props.capabilities}
                  browser={toolSupport}
                  onDismiss={() => {
                    setCapabilitiesDismissed(true);
                    stepHeading.current?.focus();
                  }}
                />
              )}
            </FirstRunReadinessStep>
          ) : null}

          {handoffOpen || step !== "providers" ? null : (
            <FirstRunProviderStep
              setup={props.providerSetup}
              onOpenProviderSettings={leaveForProviderSettings}
              onSetupClosed={() => {
                if (props.readiness.overall === "ready") continuePastProviders();
              }}
              onRescan={props.onRescan}
              readiness={props.readiness}
              scanning={props.scanning}
              {...(props.onSetProviderEnabled === undefined
                ? {}
                : { onSetProviderEnabled: setProviderEnabled })}
              {...(props.discoveryNotice === undefined
                ? {}
                : { discoveryNotice: props.discoveryNotice })}
              {...(providerClient === undefined
                ? {}
                : {
                    onInstallProviderCli: (driverKind: ProviderCliInstallDriverKind) =>
                      installProviderCli(providerClient, driverKind),
                    onStopProviderCliInstall: (driverKind: ProviderCliInstallDriverKind) =>
                      stopProviderCliInstall(providerClient, driverKind),
                  })}
            />
          )}

          {handoffOpen || step !== "project" ? null : (
            <FirstRunProjectStep
              mode={mode}
              onChooseFolder={() => openSetup("project")}
              onImportingChange={setImportingProjects}
              onSelectProject={setChosenProjectId}
              offersNoProject={props.offersNoProject === true}
              projects={folders}
              {...(props.providerFolderScan === undefined
                ? {}
                : { providerFolderScan: props.providerFolderScan })}
              selectedProjectId={handoff.project?.id}
            />
          )}

          {handoffOpen || step !== "mode" ? null : (
            <FirstRunModeStep
              autoSupported={autoSupported}
              onSelect={(mode) => {
                setChosenMode(mode);
                recordMode(mode);
              }}
              value={permissionMode}
            />
          )}

          {handoffOpen || step !== "model" ? null : (
            <FirstRunModelStep
              ariaLabel="Model for new threads"
              groups={modeGroups}
              intro="Your first thread starts with this model. You can switch models in the composer. Existing threads keep their model."
              onOpenProviderSettings={leaveForProviderSettings}
              onSelect={(selection) => track(props.onSelectModel(mode, selection))}
              unsetNote="No model is chosen. Octant will start with a ready model and show you which one it chose."
              {...(selectedModel === undefined
                ? {}
                : {
                    selectedModelId: selectedModel.modelId,
                    selectedProviderInstanceId: selectedModel.providerInstanceId,
                  })}
            />
          )}
        </div>
      </div>
      {/* Kept outside the scroller alongside the footer so setup errors stay visible
          even when a long step is scrolled. */}
      {controller.blockedMessage === undefined ? null : (
        <OctantAlert className="first-run__notice" tone="warning">
          {controller.blockedMessage}
        </OctantAlert>
      )}
      {controller.blockedMessage !== undefined || !answerRefused ? null : (
        <OctantAlert className="first-run__notice" tone="warning">
          This computer did not keep one of your answers, so setup shows what it holds. Answer
          again, or press the button again to continue without it.
        </OctantAlert>
      )}
      {controller.blockedMessage !== undefined || !controller.refused ? null : (
        <OctantAlert className="first-run__notice" tone="warning">
          This computer did not record that. Press the button again; setup is still open until it
          does.
        </OctantAlert>
      )}
      {/* Outside the scroller, so Back, Skip setup and Continue stay in view
          on a step taller than the dialog. */}
      <footer className="first-run__actions">
        <div className="first-run__buttons" data-handoff={handoffOpen || undefined}>
          {handoffOpen || back !== undefined ? (
            <OctantButton
              className="first-run__back"
              disabled={importingProjects}
              onClick={() => {
                if (importingProjects) return;
                if (handoffOpen) {
                  setFirstTask(undefined);
                  setHandoffOpen(false);
                  return;
                }
                if (back !== undefined) goTo(back);
              }}
              type="button"
              variant="outline"
            >
              <ArrowLeft aria-hidden="true" size={16} /> Back
            </OctantButton>
          ) : null}
          <OctantButton
            data-launch-control="setup"
            disabled={busy || blocked || importingProjects}
            onClick={skip}
            type="button"
            variant="outline"
          >
            {controller.submitting === "skipped" ? "Skipping…" : "Skip setup"}
          </OctantButton>
          {handoffOpen ? (
            <OctantButton
              disabled={busy || blocked || importingProjects}
              onClick={finish}
              type="button"
            >
              {controller.submitting === "completed" ? "Saving…" : handoff.primary.label}
            </OctantButton>
          ) : (
            <OctantButton
              disabled={importingProjects}
              onClick={() => {
                if (importingProjects) return;
                if (forward !== undefined) {
                  goTo(forward);
                  return;
                }
                openHandoff();
              }}
              type="button"
            >
              Continue <ArrowRight aria-hidden="true" size={16} />
            </OctantButton>
          )}
        </div>
      </footer>
    </OctantDialog>
  );
}
