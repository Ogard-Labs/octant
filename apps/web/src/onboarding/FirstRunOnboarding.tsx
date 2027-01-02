import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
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
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useHostPlatform } from "../platform";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { StatusMark } from "../ui/StatusMark";
import { OctantDialog } from "../ui/base/OctantDialog";
import { useDataFolderMove, type DataFolderBridge } from "../settings/DataFolderSettings";
import {
  projectsForMode,
  resolveFirstRunHandoff,
  type FirstRunHandoffProject,
  type FirstRunHandoffSetupTarget,
  type FirstRunTaskMode,
} from "./firstRunHandoffModel";
import { FirstRunAccessRow } from "./FirstRunAccessRow";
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
import {
  FirstRunConnect,
  firstRunConnectOffered,
  type FirstRunConnectProps,
} from "./FirstRunConnect";
import { FirstRunOptionalSetup } from "./FirstRunOptionalSetup";
import { FirstRunPicture } from "./FirstRunPicture";
import type { FirstRunScenery } from "./firstRunScenery";
import { FirstRunDataFolder } from "./FirstRunDataFolder";
import { FirstRunAppearance, type FirstRunAppearanceProps } from "./FirstRunAppearance";
import {
  FirstRunCapabilityChecks,
  type FirstRunCapabilityChecksProps,
} from "./FirstRunCapabilityChecks";
import type { FirstRunDiscoveryNotice, FirstRunReadinessSummary } from "./firstRunReadinessModel";
import {
  buildFirstRunSteps,
  firstRunStep,
  readyFirstRunSteps,
  type FirstRunStepId,
} from "./firstRunStepModel";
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
  "first-thread": "Your first thread",
};

/** How far a step has come, in the marks the rest of the app uses for it. */
const STEP_MARK = {
  ready: { glyph: "check-circle", tone: "neutral" },
  current: { glyph: "check-circle", tone: "neutral" },
  pending: { glyph: "dot", tone: "neutral" },
} as const;

export interface FirstRunOnboardingProps {
  /** The landscape the person has; absent, the one Octant starts with. */
  readonly scenery?: FirstRunScenery | undefined;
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
  readonly folderThreadsEnabled: boolean;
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
  /** Mirrors the local checkout composer's ability to create a private folder on Send. */
  readonly allowNoProject?: boolean;
  /** Optional host-side read-only scan of folders local providers already used. */
  readonly providerFolderScan?: FirstRunProviderFolderScan | undefined;
  /**
   * Optional, local window only, and absent under Strict: lists and imports
   * the provider sessions the chosen checkout Project already has. Absent hides
   * the step.
   */
  readonly sessionImport?: FirstRunSessionImportClient | undefined;
  /** Open the Project create surface — the same Choose a folder flow the shell uses. */
  readonly onCreateProject: (mode: FirstRunTaskMode) => void;
  /** Opens a draft. No folder or thread is created here. */
  readonly onStartThread: (input: {
    readonly mode: FirstRunTaskMode;
    readonly projectId: ProjectId | undefined;
    readonly prompt?: string;
  }) => void;
}

/**
 * A usable provider and model open the draft choices directly. Providers,
 * Project and Model remain accessible without walking through them in order.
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
  const [selectedStep, setSelectedStep] = useState<FirstRunStepId | undefined>(
    props.capabilities?.computerUse?.setupPending === true ? "first-thread" : undefined,
  );
  // What a first thread does not need stands on a page behind the last step. A
  // setup that a relaunch interrupted goes on there.
  const [optional, setOptional] = useState<"open" | "connect" | undefined>(
    props.capabilities?.computerUse?.setupPending === true ? "open" : undefined,
  );
  const [chosenMode, setChosenMode] = useState<PermissionMode>();
  // Off until the person answers: first run is where the question is asked,
  // so nothing earlier can have turned checks on.
  const [updateChecksAllowed, setUpdateChecksAllowed] = useState(false);
  const dataFolderMove = useDataFolderMove(props.dataFolder, controller.visible);
  const [dataFolderOpen, setDataFolderOpen] = useState(false);
  const [dataFolderAnswered, setDataFolderAnswered] = useState(false);
  const [chosenProjectId, setChosenProjectId] = useState<ProjectId>();
  const [message, setMessage] = useState<{
    readonly text: string;
    /** Set while the words are a suggestion's own, which speaks of this Project only. */
    readonly from?: FirstRunHandoffProject;
  }>({ text: "" });
  const [knownProjects, setKnownProjects] = useState(props.projects);
  const [resolving, setResolving] = useState(false);
  const [importingProjects, setImportingProjects] = useState(false);
  const unsettledWrites = useRef<Array<Promise<boolean>>>([]);
  const answerLost = useRef(false);
  const [answerRefused, setAnswerRefused] = useState(false);
  // Focusing the action below a long provider list scrolls the step title out
  // of view on open. Start at the heading; Tab still reaches the step's controls.
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const startButton = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const blocked = controller.blockedMessage !== undefined;

  // People pick a folder. An existing Project keeps its original binding
  // and model defaults, while a newly added folder uses the usual engine.
  const folders = [
    ...projectsForMode(props.projects, THREAD_ROUTE.checkout),
    ...(props.folderThreadsEnabled ? projectsForMode(props.projects, THREAD_ROUTE.folder) : []),
  ];
  const selectedFolder =
    folders.find((project) => project.id === chosenProjectId) ??
    (props.allowNoProject ? undefined : folders[0]);
  const mode: FirstRunTaskMode =
    selectedFolder?.type === THREAD_ROUTE.folder ? THREAD_ROUTE.folder : THREAD_ROUTE.checkout;

  // A folder chosen through Project create arrives as a new Project while this
  // surface is concealed. It is the folder the user just picked, so it becomes
  // the first task's Project rather than whichever one happens to be listed
  // first.
  if (knownProjects !== props.projects) {
    setKnownProjects(props.projects);
    const known = new Set(knownProjects.map((project) => String(project.id)));
    const added = projectsForMode(props.projects, THREAD_ROUTE.checkout).find(
      (project) => !known.has(String(project.id)),
    );
    if (added !== undefined && (selectedStep === "project" || !props.allowNoProject))
      setChosenProjectId(added.id);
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
      selectedStep === undefined
    ) {
      setSelectedStep("first-thread");
      setOptional("open");
      setDataFolderOpen(true);
    }
  }

  const busy = controller.submitting !== undefined || resolving;
  const modeGroups = mode === THREAD_ROUTE.folder ? props.workModelGroups : props.codeModelGroups;
  const modeModel = mode === THREAD_ROUTE.folder ? props.workModel : props.codeModel;
  const handoff = useMemo(
    () =>
      resolveFirstRunHandoff({
        mode,
        providerOverall: props.readiness.overall,
        providerHeadline: props.readiness.headline,
        projects: props.projects,
        allowNoProject: props.allowNoProject,
        preferredProjectId: chosenProjectId,
        groups: modeGroups,
        ...(modeModel === undefined ? {} : { preferredDefault: modeModel }),
      }),
    [
      mode,
      modeGroups,
      modeModel,
      chosenProjectId,
      props.projects,
      props.allowNoProject,
      props.readiness.headline,
      props.readiness.overall,
    ],
  );

  const step = firstRunStep(selectedStep, handoff.model !== undefined);
  const handoffOpen = step === "first-thread";
  const optionalOpen = handoffOpen && optional !== undefined;
  // When a rescan empties the picker, stay on Providers even when it fills again.
  if (selectedStep === "model" && step === "providers") setSelectedStep(step);

  // A person's own words go where they go. A suggestion stays with its Project.
  const { from } = message;
  const text =
    from === undefined ||
    (from.id === handoff.project?.id &&
      from.bindingRevisionId === handoff.project.bindingRevisionId)
      ? message.text
      : "";
  const prompt = text.trim() === "" ? undefined : text;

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

  // The window behind shows its landscape and no second box to write in.
  useLayoutEffect(() => {
    if (!controller.visible) return;
    const { dataset } = document.documentElement;
    dataset.octantFirstRun = "";
    return () => void delete dataset.octantFirstRun;
  }, [controller.visible]);

  // The dialog is one scroller shared by every step, so a step opened after a
  // long one started scrolled past its own header.
  useLayoutEffect(() => {
    body.current?.scrollTo?.({ top: 0, behavior: "instant" });
  }, [step, optionalOpen]);

  const selectedModel =
    modeModel !== undefined &&
    modeModel.providerInstanceId === handoff.model?.providerInstanceId &&
    modeModel.modelId === handoff.model.modelId
      ? modeModel
      : undefined;
  const steps = buildFirstRunSteps(hostPlatform, handoff.model !== undefined);
  const readySteps = readyFirstRunSteps(handoff.facts);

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
  const permissionMode: PermissionMode =
    chosenMode === "auto" && !autoSupported
      ? "ask-first"
      : (chosenMode ?? (autoSupported ? "auto" : "ask-first"));

  const accessUnanswered = props.onSetDefaultMode !== undefined && permissionMode !== chosenMode;

  function recordMode(mode: PermissionMode) {
    if (!props.onSetDefaultMode) return;
    setChosenMode(mode);
    track(props.onSetDefaultMode(mode));
  }

  function goTo(target: FirstRunStepId) {
    if (importingProjects) return;
    if (target !== step && message.from !== undefined) setMessage({ text: "" });
    setSelectedStep(target);
    setOptional(undefined);
  }

  /** A button inside the page goes away with it, or turns into the next page's
   * own answer, so focus starts the new page where opening setup starts it. */
  function turnPage(target: FirstRunStepId) {
    goTo(target);
    stepHeading.current?.focus();
  }

  function turnToOptional(page: typeof optional) {
    if (importingProjects) return;
    setOptional(page);
    stepHeading.current?.focus();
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
    const primary = handoff.primary;
    if (primary.kind === "setup") {
      openSetup(primary.target);
      return;
    }
    // Only Start accepts the visible default. Skip never changes permissions.
    if (accessUnanswered) recordMode(permissionMode);
    void resolveWith(() => {
      const draft = currentDraft.current;
      if (draft === undefined || draft.projectId !== primary.projectId || draft.mode !== mode)
        return;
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
    props.onCreateProject(THREAD_ROUTE.checkout);
  }

  function leaveForProviderSettings() {
    openSetup("providers");
    goTo("first-thread");
  }

  const refusal =
    controller.blockedMessage ??
    (answerRefused
      ? "This computer did not keep one of your answers, so setup shows what it holds. Answer again, or press the button again to continue without it."
      : controller.refused
        ? "This computer did not record that. Press the button again; setup is still open until it does."
        : undefined);

  return (
    <OctantDialog
      className="first-run"
      initialFocus={stepHeading}
      label="Welcome to Octant"
      labelledBy={titleId}
      onClose={skip}
      open={controller.visible}
    >
      <div className="first-run__frame">
        <nav aria-label="Setup steps" className="first-run__side">
          <FirstRunPicture scenery={props.scenery} />
          <h2 className="first-run__title" id={titleId} aria-label="Welcome to Octant">
            <svg aria-hidden="true" focusable="false" viewBox="0 0 100 100" width={26} height={26}>
              <use href="./icons.svg#aperture" />
            </svg>
            <span>
              <span>Welcome</span> <span>to Octant</span>
            </span>
          </h2>
          <ol className="first-run__steps">
            {steps.map((descriptor) => {
              const current = descriptor.id === step;
              const ready = readySteps.has(descriptor.id);
              const progress = current ? "current" : ready ? "ready" : "pending";
              return (
                <li key={descriptor.id}>
                  <OctantButton
                    aria-current={current ? "page" : undefined}
                    aria-label={`${descriptor.title} ${descriptor.summary}${ready ? " Ready." : ""}`}
                    className="first-run__step-link"
                    data-progress={progress}
                    disabled={importingProjects}
                    onClick={() => goTo(descriptor.id)}
                    type="button"
                    variant="bare"
                  >
                    <StatusMark state={STEP_MARK[progress]} />
                    <span>{descriptor.title}</span>
                  </OctantButton>
                </li>
              );
            })}
          </ol>
        </nav>

        <div className="first-run__main">
          <div className="first-run__body" data-handoff={handoffOpen || undefined} ref={body}>
            <div
              className="first-run__panel"
              onFocusCapture={(event) => {
                // A late provider probe can choose the initial page until a person
                // works in it. Keep an open account form or setup choice in place.
                if (selectedStep === undefined && event.target !== stepHeading.current)
                  setSelectedStep(step);
              }}
            >
              <h3 className="first-run__step-title" ref={stepHeading} tabIndex={-1}>
                {optionalOpen ? "Optional setup" : STEP_HEADING[step]}
              </h3>
              {handoffOpen && !optionalOpen ? (
                <FirstRunReadinessStep
                  access={
                    handoff.model !== undefined && props.onSetDefaultMode ? (
                      <FirstRunAccessRow
                        autoSupported={autoSupported}
                        onSelect={recordMode}
                        value={permissionMode}
                      />
                    ) : null
                  }
                  handoff={handoff}
                  message={{
                    text,
                    suggested: message.from !== undefined,
                    onWrite: (next) => setMessage({ text: next }),
                    onSuggest: (next) =>
                      setMessage(
                        next !== undefined && handoff.project !== undefined
                          ? { text: next, from: handoff.project }
                          : { text: "" },
                      ),
                    onStart: () => {
                      if (busy || blocked) return;
                      // Writing answers no question: with the proposed access
                      // still unanswered, Start is where a person accepts it.
                      if (accessUnanswered) startButton.current?.focus();
                      else finish();
                    },
                  }}
                  onConnect={
                    props.connect !== undefined && firstRunConnectOffered(props.connect)
                      ? () => turnToOptional("connect")
                      : undefined
                  }
                  onSetup={openSetup}
                  onChange={turnPage}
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
                />
              ) : null}
              {optionalOpen ? (
                <FirstRunOptionalSetup
                  options={
                    <>
                      {props.appearance && (
                        <FirstRunAppearance {...props.appearance} track={track} />
                      )}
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
                  {...(mode !== THREAD_ROUTE.checkout ||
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
                      <FirstRunConnect
                        {...props.connect}
                        startOpen={optional === "connect"}
                        track={track}
                      />
                    )
                  }
                  dataFolder={
                    <FirstRunDataFolder
                      move={dataFolderMove}
                      onOpenChange={setDataFolderOpen}
                      open={dataFolderOpen}
                    />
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
                </FirstRunOptionalSetup>
              ) : null}

              {step !== "providers" ? null : (
                <FirstRunProviderStep
                  setup={props.providerSetup}
                  onOpenProviderSettings={leaveForProviderSettings}
                  onSetupClosed={() => {
                    if (props.readiness.overall === "ready") goTo("first-thread");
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

              {step !== "project" ? null : (
                <FirstRunProjectStep
                  allowNoProject={props.allowNoProject}
                  mode={mode}
                  onChooseFolder={() => openSetup("project")}
                  onImportingChange={setImportingProjects}
                  onSelectProject={setChosenProjectId}
                  projects={folders}
                  {...(props.providerFolderScan === undefined
                    ? {}
                    : { providerFolderScan: props.providerFolderScan })}
                  selectedProjectId={handoff.project?.id}
                />
              )}

              {step !== "model" ? null : (
                <FirstRunModelStep
                  ariaLabel="Model for new threads"
                  groups={modeGroups}
                  intro="Your first thread starts with this model. You can switch anytime in the composer. Existing threads keep their model."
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
          {/* Kept outside the scroller with the foot, so a refusal is in view
            however far a long step is scrolled. */}
          {refusal === undefined ? null : (
            <OctantAlert className="first-run__refusal" layout="row" tone="warning">
              {refusal}
            </OctantAlert>
          )}
          <footer className="first-run__foot">
            <OctantButton
              data-launch-control="setup"
              disabled={busy || blocked || importingProjects}
              onClick={skip}
              size="lg"
              type="button"
              variant="ghost"
            >
              {controller.submitting === "skipped" ? "Skipping…" : "Skip setup"}
            </OctantButton>
            <span className="first-run__gap" />
            {handoffOpen ? (
              <>
                <OctantButton
                  disabled={importingProjects}
                  onClick={() => turnToOptional(optionalOpen ? undefined : "open")}
                  size="lg"
                  type="button"
                  variant="ghost"
                >
                  {optionalOpen ? "Back" : "Optional setup"}
                </OctantButton>
                <OctantButton
                  disabled={busy || blocked || importingProjects}
                  onClick={finish}
                  // The key that brought the focus here may still be held.
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && event.repeat) event.preventDefault();
                  }}
                  ref={startButton}
                  size="lg"
                  type="button"
                >
                  {controller.submitting === "completed" ? "Saving…" : handoff.primary.label}
                </OctantButton>
              </>
            ) : (
              <OctantButton
                disabled={importingProjects}
                onClick={() => turnPage("first-thread")}
                size="lg"
                type="button"
                // Until a provider is ready, setting one up is this step's lead.
                variant={
                  step === "providers" && props.readiness.overall !== "ready"
                    ? "secondary"
                    : "default"
                }
              >
                Continue
              </OctantButton>
            )}
          </footer>
        </div>
      </div>
    </OctantDialog>
  );
}
