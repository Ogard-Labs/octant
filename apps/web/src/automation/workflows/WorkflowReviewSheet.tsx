import type { AutomationClient } from "@octant/client-runtime";
import type {
  ScriptedWorkflowTriggerChoices,
  ScriptedWorkflowTriggerControl,
} from "@octant/contracts/scripted-workflow-triggers";
import { WorkflowTriggerFields } from "./WorkflowTriggerFields";
import { SCRIPTED_WORKFLOW_LEVELS } from "@octant/contracts/scripted-workflows";
import type {
  ScriptedWorkflowRouteChoices,
  ScriptedWorkflowRouteDefinitionAnswer,
  ScriptedWorkflowRouteRefusal,
} from "@octant/contracts/scripted-workflow-routes";
import { accessLevelName } from "@octant/domain/access-level-names";
import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import "../../ui/base/octant-form-dialog.css";
import "../../styles/workflow-sheets.css";
import { OctantAlert } from "../../ui/base/OctantAlert";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantCollapsible } from "../../ui/base/OctantCollapsible";
import { OctantSelectField, type OctantSelectOption } from "../../ui/base/OctantSelect";
import { OctantDialogFooter, OctantDialogHeader } from "../../ui/base/OctantDialogParts";
import { OctantSheet } from "../../ui/base/OctantSheet";
import type {
  WorkflowCommandOutcome,
  WorkflowFoundDefinition,
  WorkflowOfferedModel,
  WorkflowsLoad,
} from "./workflowLoads";
import { isRecord } from "./workflowPresentation";

/**
 * The sheet that shows one definition file before the person enables it. It
 * binds what it showed: Enable carries the digests of the file, the
 * declaration and the facts on screen, plus the reviewed trigger generation.
 * The host can refuse an Enable whose file or triggers changed.
 */

type ModelChoice = ScriptedWorkflowRouteChoices["defaultModel"];

export interface WorkflowReviewSheetProps {
  readonly open: boolean;
  readonly read: WorkflowsLoad<ScriptedWorkflowRouteDefinitionAnswer>;
  readonly offered: ReadonlyArray<WorkflowOfferedModel>;
  /** The run-tree agent-turn limit from Settings, shown beside the level. */
  readonly agentTurnLimit: number;
  readonly choices: ScriptedWorkflowRouteChoices | undefined;
  readonly onChoicesChange: (choices: ScriptedWorkflowRouteChoices) => void;
  readonly triggersOnly?: boolean;
  readonly onEnable: (reviewed: {
    readonly sourceDigest: string;
    readonly declarationDigest: string;
    readonly commandsReviewed?: true;
    readonly factsDigest: string;
    readonly expectedGeneration?: number;
    readonly triggers?: ScriptedWorkflowTriggerChoices;
  }) => Promise<WorkflowCommandOutcome>;
  readonly triggerClient?: Pick<AutomationClient, "eventSources" | "listFinishWaitTargets">;
  readonly onChangeTriggers?: (reviewed: {
    readonly expectedRevisionId: string;
    readonly expectedGeneration: number;
    readonly triggers: ScriptedWorkflowTriggerChoices;
  }) => Promise<WorkflowCommandOutcome>;
  readonly onRepairTriggers?: (generation: number) => Promise<WorkflowCommandOutcome>;
  readonly onControlTrigger?: (
    control: ScriptedWorkflowTriggerControl,
  ) => Promise<WorkflowCommandOutcome>;
  readonly onClose: () => void;
}

const NOT_DESCRIBED_WORDS = {
  "workflows-off": "Workflows is off, so the file was not described. Turn it on in Settings first.",
  "unsupported-platform": "Workflows does not run on this platform, so the file was not described.",
  "runtime-unavailable":
    "The workflow runtime is not available on this computer, so the file was not described.",
} as const;

const REFUSAL_WORDS: Readonly<Record<string, string>> = {
  "workflows-off": "Workflows is off.",
  "unsupported-platform": "Workflows does not run on this platform.",
  "source-contains-secret": "The file holds something that looks like a secret, so it is refused.",
  "provider-refuses-unattended":
    "A provider you chose refuses unattended turns, so a workflow cannot use it.",
  "invalid-choices": "The choices do not match the models the file declares.",
  "stale-generation":
    "The workflow or its triggers changed since you opened this. Close the sheet and review it again.",
  "project-inactive": "The Project is not active.",
  "above-project-limit":
    "This run's level is above this Project's highest level. Change it on the Project's page, or cancel the run.",
  "project-unavailable": "The Project is not available.",
  "provider-disabled":
    "A provider you chose is off. For a model on Octant Harness, turn the harness on in Settings › General › Experimental.",
  unauthorized: "These choices are not authorized.",
  erasing: "The Project is being erased.",
};

/** A sentence for a refusal: the host's own words when it sent some. */
export function workflowRefusalSentence(
  reason: string,
  message: string | undefined,
  refusal: ScriptedWorkflowRouteRefusal | undefined,
): string {
  if (reason === "changed-since-review") {
    const part = refusal?.changed ?? "file";
    return `The ${part} changed since you opened this. Close the sheet and review it again.`;
  }
  return message ?? REFUSAL_WORDS[reason] ?? "This computer refused this.";
}

function displayJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

export function WorkflowCodeBlock(props: { readonly label: string; readonly text: string }) {
  return (
    <pre aria-label={props.label} className="workflow-sheet__code" tabIndex={0}>
      {props.text}
    </pre>
  );
}

/**
 * A digest or id as a person reads it: its first eight characters, the whole
 * value in the tooltip. The full value is what Enable
 * and Reauthorize send; nobody compares 64 characters by eye.
 */
export function WorkflowDigest(props: { readonly value: string }) {
  const bare = props.value.replace(/^sha256:/, "");
  const short = bare.length > 8 ? bare.slice(0, 8) : bare;
  return <code title={props.value}>{short}</code>;
}

export function WorkflowFactsList(props: {
  readonly facts: Readonly<Record<string, unknown>>;
  readonly digest: string;
}) {
  const entries = Object.entries(props.facts);
  return (
    <div className="workflow-sheet__facts">
      <dl className="workflow-sheet__pairs">
        {entries.map(([key, value]) => (
          <div className="workflow-sheet__pair" key={key}>
            <dt>{key}</dt>
            <dd>{typeof value === "string" ? value : displayJson(value)}</dd>
          </div>
        ))}
      </dl>
      <p className="workflow-sheet__digest">
        Facts digest <WorkflowDigest value={props.digest} />
      </p>
    </div>
  );
}

export function WorkflowSheetFrame(props: {
  readonly open: boolean;
  readonly label: string;
  readonly title: string;
  readonly subtitle?: ReactNode;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly foot: ReactNode;
  /** Where focus lands when the sheet opens. Without it, the first control in the sheet. */
  readonly initialFocus?: RefObject<HTMLElement | null>;
}) {
  const titleId = useId();
  return (
    <OctantSheet
      className="octant-form-dialog workflow-sheet"
      {...(props.initialFocus === undefined ? {} : { initialFocus: props.initialFocus })}
      label={props.label}
      onClose={props.onClose}
      open={props.open}
    >
      <OctantDialogHeader description={props.subtitle} title={props.title} titleId={titleId} />
      <div className="octant-form-dialog__body workflow-sheet__body">{props.children}</div>
      <OctantDialogFooter>{props.foot}</OctantDialogFooter>
    </OctantSheet>
  );
}

/** The model keys the declaration names, and the effort each one asks for. */
function declaredModels(declaration: unknown): ReadonlyMap<string, string | undefined> {
  const keys = new Map<string, string | undefined>();
  if (!isRecord(declaration) || !isRecord(declaration.models)) return keys;
  for (const [key, value] of Object.entries(declaration.models)) {
    keys.set(key, isRecord(value) && typeof value.effort === "string" ? value.effort : undefined);
  }
  return keys;
}

function describedDeclaration(found: WorkflowFoundDefinition) {
  return found.declaration.status === "described" ? found.declaration : undefined;
}

interface ReviewedCommand {
  readonly key: string;
  readonly run: string;
  readonly action: string | undefined;
  /** Where it runs, what it reads from the environment and how long it may take, said once. */
  readonly sentence: string;
}

/** "apps/web in the agent's checkout", "the Project's folder". */
function commandPlace(where: "project" | "agent-checkout", folder: string): string {
  const root = where === "project" ? "the Project's folder" : "the agent's checkout";
  const trimmed = folder.replace(/^\.\/?/, "");
  return trimmed === "" ? root : `${trimmed} in ${root}`;
}

/** "CI", "CI and TEST_GROUP", "A, B and C". */
function listInWords(items: ReadonlyArray<string>): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1] ?? ""}`;
}

/** A reference alone cannot tell the person what the host resolved at review. */
function reviewedCommands(declaration: unknown): ReadonlyArray<ReviewedCommand> | undefined {
  if (!isRecord(declaration) || !("commands" in declaration)) return [];
  if (!isRecord(declaration.commands)) return undefined;
  const commands: ReviewedCommand[] = [];
  for (const [key, entry] of Object.entries(declaration.commands)) {
    if (!isRecord(entry) || typeof entry.run !== "string" || !entry.run.trim()) return undefined;
    const { action, env = [], folder = ".", where = "project", timeout = "10 minutes" } = entry;
    if (
      (action !== undefined && typeof action !== "string") ||
      !Array.isArray(env) ||
      !env.every((name) => typeof name === "string") ||
      typeof folder !== "string" ||
      typeof timeout !== "string" ||
      (where !== "project" && where !== "agent-checkout")
    )
      return undefined;
    const reads = env.length === 0 ? "" : `, reading ${listInWords(env)} from the environment`;
    commands.push({
      key,
      run: entry.run,
      action,
      sentence: `Runs in ${commandPlace(where, folder)}${reads}, for at most ${timeout}.`,
    });
  }
  return commands;
}

/** What each kind of call lets a run do, said as the start of a sentence. */
const CALL_SITE_WORDS = {
  agent: "Starts an agent turn",
  command: "Runs a reviewed command",
  ask: "Asks you a question",
  wait: "Waits for something outside the run",
  start: "Starts another workflow",
} as const;

function callSiteLines(callSites: unknown): ReadonlyArray<string> {
  if (!isRecord(callSites)) return [];
  const lines: string[] = [];
  for (const name of ["agent", "command", "ask", "wait", "start"] as const) {
    const count = callSites[name];
    if (typeof count === "number" && Number.isFinite(count) && count > 0) {
      lines.push(
        `${CALL_SITE_WORDS[name]} from ${count === 1 ? "1 place" : `${String(count)} places`} in the file.`,
      );
    }
  }
  return lines;
}

const modelOptionId = (providerInstanceId: string, modelId: string): string =>
  JSON.stringify([providerInstanceId, modelId]);

function modelFromOptionId(
  id: string,
  offered: ReadonlyArray<WorkflowOfferedModel>,
): WorkflowOfferedModel | undefined {
  return offered.find((model) => modelOptionId(model.providerInstanceId, model.modelId) === id);
}

function isAvailable(choice: ModelChoice, offered: ReadonlyArray<WorkflowOfferedModel>): boolean {
  return offered.some(
    (model) =>
      model.providerInstanceId === choice.providerInstanceId && model.modelId === choice.model,
  );
}

function withEffort(model: WorkflowOfferedModel, effort: string | undefined): ModelChoice {
  return {
    providerInstanceId: model.providerInstanceId,
    model: model.modelId,
    ...(effort === undefined ? {} : { effort }),
  };
}

/**
 * What the pickers show: the person's choices, else the enabled revision's
 * own, else the first model that is offered. Every declared key has a choice.
 */
function effectiveChoices(
  found: WorkflowFoundDefinition | undefined,
  available: ReadonlyArray<WorkflowOfferedModel>,
  choices: ScriptedWorkflowRouteChoices | undefined,
): ScriptedWorkflowRouteChoices | undefined {
  if (found === undefined) return choices;
  const snapshot = found.enabled?.snapshot;
  const first = available[0];
  const defaultModel =
    choices?.defaultModel ??
    snapshot?.defaultModel ??
    (first === undefined ? undefined : withEffort(first, undefined));
  if (defaultModel === undefined) return undefined;
  const base = choices?.models ?? snapshot?.models ?? {};
  const models: Record<string, ModelChoice> = {};
  for (const [key, effort] of declaredModels(describedDeclaration(found)?.declaration)) {
    const previous = base[key];
    models[key] =
      previous !== undefined && (effort === undefined || previous.effort === effort)
        ? previous
        : { ...defaultModel, ...(effort === undefined ? {} : { effort }) };
  }
  return { level: choices?.level ?? snapshot?.level ?? "ask-first", defaultModel, models };
}

export function WorkflowReviewSheet(props: WorkflowReviewSheetProps) {
  const loaded =
    props.read.status === "ready" && props.read.value.status === "found"
      ? props.read.value
      : undefined;
  // Choice refreshes can read new facts, but trigger edits belong to the
  // original plan. Two revisions with no plan both have generation zero.
  const [triggerReview, setTriggerReview] = useState<WorkflowFoundDefinition>();
  if (loaded !== undefined && triggerReview === undefined) setTriggerReview(loaded);
  const triggerView = triggerReview?.triggers;
  const [editedTriggers, setEditedTriggers] = useState<ScriptedWorkflowTriggerChoices>();
  const triggers = editedTriggers ?? triggerView?.items ?? [];
  // Trigger-only edits bind the revision shown when the sheet opened,
  // including its frozen commands even if a saved action has since changed.
  const pinned =
    loaded !== undefined &&
    props.triggersOnly &&
    props.onChangeTriggers !== undefined &&
    triggerReview?.enabled?.active === true &&
    triggerReview.diff.status === "same"
      ? triggerReview
      : undefined;
  const found = pinned ?? loaded;
  const triggerRevision = pinned?.enabled;
  const showTriggerOutcome = (outcome: WorkflowCommandOutcome): WorkflowCommandOutcome => {
    if (outcome.status === "done" && outcome.answer?.status === "changed") {
      const next = outcome.answer.triggers;
      setTriggerReview((current) =>
        current !== undefined && next.generation >= (current.triggers?.generation ?? 0)
          ? { ...current, triggers: next }
          : current,
      );
    }
    if (outcome.status === "refused" && outcome.reason === "stale-generation") {
      return {
        ...outcome,
        message: workflowRefusalSentence(outcome.reason, outcome.message, outcome.refusal),
      };
    }
    return outcome;
  };
  const repairTriggers = props.onRepairTriggers;
  const controlTrigger = props.onControlTrigger;
  const saveTriggers = async () => {
    if (
      props.onChangeTriggers === undefined ||
      triggerRevision === undefined ||
      editedTriggers === undefined
    )
      return;
    setBusy(true);
    try {
      const outcome = showTriggerOutcome(
        await props.onChangeTriggers({
          expectedRevisionId: triggerRevision.revisionId,
          expectedGeneration: triggerView?.generation ?? 0,
          triggers: editedTriggers,
        }),
      );
      if (outcome.status === "done") {
        setEditedTriggers(undefined);
        setAnswer({ read: props.read });
      }
      if (outcome.status === "refused")
        setAnswer({
          read: props.read,
          message: workflowRefusalSentence(outcome.reason, outcome.message, outcome.refusal),
        });
      if (outcome.status === "lost")
        setAnswer({
          read: props.read,
          message: "Octant did not respond. Refresh the trigger settings before trying again.",
        });
    } finally {
      setBusy(false);
    }
  };
  const refused = new Set(found?.refusesUnattended ?? []);
  const available = props.offered.filter((model) => !refused.has(model.providerInstanceId));
  const shown = triggerRevision?.snapshot ?? effectiveChoices(found, available, props.choices);

  // The facts a facts-changed refusal sent belong to the read they answered.
  const [answer, setAnswer] = useState<{
    readonly read: typeof props.read;
    readonly facts?: { readonly facts: Readonly<Record<string, unknown>>; readonly digest: string };
    readonly message?: string;
  }>({ read: props.read });
  const [busy, setBusy] = useState(false);
  const current = answer.read === props.read ? answer : { read: props.read };

  // A sheet that was handed no choices tells the host what it is showing, so
  // the facts it reads and the command it sends are those of the pickers.
  const announced = useRef(false);
  useEffect(() => {
    if (!props.open) announced.current = false;
    if (
      triggerRevision !== undefined ||
      props.choices !== undefined ||
      shown === undefined ||
      announced.current
    )
      return;
    announced.current = true;
    props.onChoicesChange(shown);
  });

  const declaration =
    triggerRevision !== undefined
      ? {
          status: "described" as const,
          declaration: triggerRevision.declaration,
          digest: triggerRevision.declarationDigest,
        }
      : found === undefined
        ? undefined
        : describedDeclaration(found);
  const commands = reviewedCommands(declaration?.declaration);
  const showsCommands = commands !== undefined && commands.length > 0;
  const permitsCommands = shown?.level === "auto" || shown?.level === "full-access";
  const factsRead = found?.facts.status === "read" ? found.facts : undefined;
  const factsNow =
    current.facts ??
    (factsRead === undefined
      ? undefined
      : { facts: factsRead.facts, digest: factsRead.factsDigest });
  const chosenAvailable =
    shown !== undefined &&
    props.choices !== undefined &&
    isAvailable(shown.defaultModel, available) &&
    Object.values(shown.models).every((choice) => isAvailable(choice, available));
  const canEnable =
    found !== undefined &&
    declaration !== undefined &&
    commands !== undefined &&
    (commands.length === 0 || permitsCommands) &&
    !found.redactionChanged &&
    factsNow !== undefined &&
    chosenAvailable &&
    !busy;

  const change = (next: Partial<ScriptedWorkflowRouteChoices>) => {
    if (shown !== undefined) props.onChoicesChange({ ...shown, ...next });
  };

  const enable = async () => {
    if (!canEnable || found === undefined || declaration === undefined || factsNow === undefined) {
      return;
    }
    setBusy(true);
    const reviewed = {
      sourceDigest: found.file.digest,
      declarationDigest: declaration.digest,
      ...(showsCommands ? { commandsReviewed: true as const } : {}),
      factsDigest: factsNow.digest,
      ...(triggerView === undefined ? {} : { expectedGeneration: triggerView.generation }),
      ...(editedTriggers === undefined ? {} : { triggers: editedTriggers }),
    };
    let outcome: WorkflowCommandOutcome;
    try {
      outcome = await props.onEnable(reviewed);
    } finally {
      setBusy(false);
    }
    if (outcome.status === "refused") {
      const refusal = outcome.refusal;
      if (
        outcome.reason === "facts-changed" &&
        refusal?.facts !== undefined &&
        refusal.factsDigest !== undefined
      ) {
        setAnswer({
          read: props.read,
          facts: { facts: refusal.facts, digest: refusal.factsDigest },
          message:
            "The facts changed since you opened this. Review the facts below and enable again.",
        });
      } else {
        setAnswer({
          read: props.read,
          message: workflowRefusalSentence(outcome.reason, outcome.message, refusal),
        });
      }
    } else if (outcome.status === "lost") {
      setAnswer({
        read: props.read,
        message: "This computer did not answer. Press Enable again to retry.",
      });
    }
  };

  return (
    <WorkflowSheetFrame
      foot={
        <>
          <OctantButton onClick={props.onClose} type="button" variant="secondary">
            Close
          </OctantButton>
          {triggerRevision !== undefined ? (
            <OctantButton
              disabled={editedTriggers === undefined || busy}
              onClick={() => void saveTriggers()}
              type="button"
            >
              Save trigger changes
            </OctantButton>
          ) : (
            <OctantButton disabled={!canEnable} onClick={() => void enable()} type="button">
              {props.onChangeTriggers !== undefined &&
              found?.enabled?.active === true &&
              found.diff.status === "changed"
                ? "Review and enable"
                : "Enable"}
            </OctantButton>
          )}
        </>
      }
      label="Review workflow"
      onClose={props.onClose}
      open={props.open}
      title={found === undefined ? "Review workflow" : `Review ${found.name}`}
    >
      {props.read.status === "loading" ? (
        <p className="workflow-sheet__note" role="status">
          Reading the file.
        </p>
      ) : null}
      {props.read.status === "refused" ? (
        <OctantAlert tone="warning">
          {workflowRefusalSentence(props.read.reason, props.read.message, undefined)}
        </OctantAlert>
      ) : null}
      {props.read.status === "failed" ? (
        <OctantAlert tone="danger">{props.read.message}</OctantAlert>
      ) : null}
      {props.read.status === "ready" && found === undefined ? (
        <OctantAlert tone="warning">
          {
            "The file cannot be shown. It may have been moved or removed; close this and review it again."
          }
        </OctantAlert>
      ) : null}
      {found === undefined ? null : (
        <>
          {current.message === undefined ? null : (
            <OctantAlert tone="warning">{current.message}</OctantAlert>
          )}
          {found.redactionChanged ? (
            <OctantAlert tone="warning">
              Redaction changed this source, so Enable will be refused. Remove the secret from the
              file and review it again.
            </OctantAlert>
          ) : null}
          <MayDoSection
            agentTurnLimit={props.agentTurnLimit}
            callSites={found.callSites}
            commands={commands}
            declaration={declaration?.declaration}
          />
          {props.onChangeTriggers === undefined ? null : (
            <WorkflowTriggerFields
              declaration={declaration?.declaration}
              view={triggerView}
              value={triggers}
              onChange={setEditedTriggers}
              {...(props.triggerClient === undefined ? {} : { client: props.triggerClient })}
              {...(repairTriggers === undefined
                ? {}
                : {
                    onRepair: async () =>
                      showTriggerOutcome(await repairTriggers(triggerView?.generation ?? 0)),
                  })}
              {...(controlTrigger === undefined
                ? {}
                : {
                    onControl: async (control) => showTriggerOutcome(await controlTrigger(control)),
                  })}
            />
          )}
          <section className="workflow-sheet__section">
            <h3>Access and models</h3>
            {showsCommands ? (
              <p className="workflow-sheet__note">
                {shown?.level === "auto"
                  ? "Auto runs reviewed commands unattended until the run receives outside content. Then Octant asks you before each command."
                  : shown?.level === "full-access"
                    ? "Full access runs reviewed commands without asking, even after the run receives outside content."
                    : "Choose Auto or Full access to enable a workflow with commands."}
              </p>
            ) : null}
            {triggerRevision === undefined && available.length === 0 ? (
              <p className="workflow-sheet__note">
                No model is available: every provider offered refuses unattended turns.
              </p>
            ) : null}
            {triggerRevision !== undefined ? (
              <dl className="workflow-sheet__pairs">
                <div className="workflow-sheet__pair">
                  <dt>Access</dt>
                  <dd>{accessLevelName(triggerRevision.snapshot.level)}</dd>
                </div>
                <div className="workflow-sheet__pair">
                  <dt>Default model</dt>
                  <dd>{triggerRevision.snapshot.defaultModel.model}</dd>
                </div>
                {Object.entries(triggerRevision.snapshot.models).map(([key, model]) => (
                  <div className="workflow-sheet__pair" key={key}>
                    <dt>Model for {key}</dt>
                    <dd>{model.model}</dd>
                  </div>
                ))}
              </dl>
            ) : shown === undefined ? null : (
              <div className="workflow-sheet__pickers">
                <label className="workflow-sheet__picker">
                  <span>Access</span>
                  <OctantSelectField
                    aria-label="Access"
                    onValueChange={(level) => {
                      const next = SCRIPTED_WORKFLOW_LEVELS.find((value) => value === level);
                      if (next !== undefined) change({ level: next });
                    }}
                    options={SCRIPTED_WORKFLOW_LEVELS.map((level) => ({
                      id: level,
                      label: accessLevelName(level),
                    }))}
                    value={shown.level}
                  />
                </label>
                <ModelPicker
                  available={available}
                  choice={shown.defaultModel}
                  label="Default model"
                  onChoose={(model) =>
                    change({ defaultModel: withEffort(model, shown.defaultModel.effort) })
                  }
                />
                {[...declaredModels(declaration?.declaration)].map(([key, effort]) => (
                  <ModelPicker
                    available={available}
                    choice={shown.models[key]}
                    key={key}
                    label={`Model for ${key}`}
                    onChoose={(model) =>
                      change({ models: { ...shown.models, [key]: withEffort(model, effort) } })
                    }
                  />
                ))}
              </div>
            )}
            {factsNow === undefined && found.facts.status !== "unreadable" ? (
              <p className="workflow-sheet__note">Pick the models first; the facts follow them.</p>
            ) : null}
          </section>
          {triggerRevision === undefined ? (
            <DiffSection found={found} />
          ) : (
            <p className="workflow-sheet__note">
              Triggers use the enabled revision shown here. Open Review to change commands,
              permissions or models.
            </p>
          )}
          {/* What a person decides on is above, in sentences. The file, its
              schemas and the digests Enable binds stay one click away: a sheet
              that led with hashes and JSON asked a person to read them first. */}
          <OctantCollapsible
            className="workflow-sheet__details"
            summary="Details"
            summaryClassName="workflow-sheet__details-summary"
          >
            <div className="workflow-sheet__details-body">
              <section className="workflow-sheet__section">
                <h3>Source</h3>
                <p className="workflow-sheet__digest">{`.octant/workflows/${found.name}.ts`}</p>
                <WorkflowCodeBlock label="Source" text={found.source} />
                <p className="workflow-sheet__digest">
                  File digest <WorkflowDigest value={found.file.digest} />
                </p>
              </section>
              <section className="workflow-sheet__section">
                <h3>Declaration</h3>
                <DeclarationView declaration={declaration ?? found.declaration} />
              </section>
              <section className="workflow-sheet__section">
                <h3>Facts</h3>
                {factsNow !== undefined ? (
                  <WorkflowFactsList digest={factsNow.digest} facts={factsNow.facts} />
                ) : found.facts.status === "unreadable" ? (
                  <p className="workflow-sheet__note">
                    {`The facts could not be read from ${found.facts.source}.`}
                  </p>
                ) : (
                  <p className="workflow-sheet__note">The facts follow the models you pick.</p>
                )}
              </section>
            </div>
          </OctantCollapsible>
        </>
      )}
    </WorkflowSheetFrame>
  );
}

/**
 * What the workflow may do, in sentences: what it is for, what it calls, the
 * commands it runs and where, and the most it may spend in agent turns.
 */
function MayDoSection(props: {
  readonly declaration: unknown;
  readonly callSites: unknown;
  readonly commands: ReadonlyArray<ReviewedCommand> | undefined;
  readonly agentTurnLimit: number;
}) {
  const description =
    isRecord(props.declaration) && typeof props.declaration.description === "string"
      ? props.declaration.description
      : undefined;
  const lines = callSiteLines(props.callSites);
  const { commands } = props;
  return (
    <section className="workflow-sheet__section">
      <h3>What it may do</h3>
      {description === undefined ? null : <p className="workflow-sheet__lead">{description}</p>}
      {lines.length === 0 ? null : (
        <ul className="workflow-sheet__list">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {commands === undefined ? (
        <OctantAlert tone="danger">
          Octant could not show every command. Check the declaration and review it again.
        </OctantAlert>
      ) : commands.length === 0 ? null : (
        <>
          {commands.map((command) => (
            <div className="workflow-sheet__command" key={command.key}>
              <p className="workflow-sheet__command-name">
                {command.action === undefined ? command.key : `${command.key} · ${command.action}`}
              </p>
              <WorkflowCodeBlock label={`Command ${command.key}`} text={command.run} />
              <p className="workflow-sheet__note">{command.sentence}</p>
            </div>
          ))}
          <p className="workflow-sheet__note">
            Commands run the Project’s current code, which may change after you review it.
          </p>
        </>
      )}
      <p className="workflow-sheet__note">
        {`${lines.length === 0 ? "" : "Each count is places in the file, not a limit on how often they run. "}A run and everything it starts may take at most ${String(props.agentTurnLimit)} agent turns; change it in Settings.`}
      </p>
    </section>
  );
}

function ModelPicker(props: {
  readonly available: ReadonlyArray<WorkflowOfferedModel>;
  readonly choice: ModelChoice | undefined;
  readonly label: string;
  readonly onChoose: (model: WorkflowOfferedModel) => void;
}) {
  const options: ReadonlyArray<OctantSelectOption> = props.available.map((model) => ({
    id: modelOptionId(model.providerInstanceId, model.modelId),
    label: model.label,
  }));
  const value =
    props.choice === undefined
      ? ""
      : modelOptionId(props.choice.providerInstanceId, props.choice.model);
  return (
    <label className="workflow-sheet__picker">
      <span>{props.label}</span>
      <OctantSelectField
        aria-label={props.label}
        onValueChange={(id) => {
          const model = modelFromOptionId(id, props.available);
          if (model !== undefined) props.onChoose(model);
        }}
        options={options}
        placeholder="Choose a model"
        value={options.some((option) => option.id === value) ? value : ""}
      />
    </label>
  );
}

function DiffSection(props: { readonly found: WorkflowFoundDefinition }) {
  const { diff, declaration, enabled } = props.found;
  return (
    <section className="workflow-sheet__section">
      <h3>Changes since the enabled revision</h3>
      {diff.status === "not-enabled" ? (
        <p className="workflow-sheet__note">Not enabled yet, so there is nothing to compare.</p>
      ) : diff.status !== "changed" ? (
        <p className="workflow-sheet__note">
          {enabled !== undefined &&
          declaration.status === "described" &&
          declaration.digest !== enabled.declarationDigest
            ? "The file is unchanged, but the declaration changed. Review the resolved details before enabling."
            : "The file is unchanged."}
        </p>
      ) : (
        <div className="workflow-sheet__diff">
          <p className="workflow-sheet__note">{`First changed line: ${String(diff.firstLine)}`}</p>
          <div className="workflow-sheet__diff-block">
            <pre
              aria-label="Removed lines"
              className="workflow-sheet__code workflow-sheet__code--removed"
              tabIndex={0}
            >
              <DiffLines lines={diff.removed} />
            </pre>
            <pre
              aria-label="Added lines"
              className="workflow-sheet__code workflow-sheet__code--added"
              tabIndex={0}
            >
              <DiffLines lines={diff.added} />
            </pre>
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * One changed line per span, so the stylesheet can mark each with − or +:
 * the tint alone would leave old and new apart only by colour. The marks are
 * drawn, not text, so a copy of the block stays the file's own lines.
 */
function DiffLines(props: { readonly lines: readonly string[] }) {
  return props.lines.map((line, index) => (
    <Fragment key={index}>
      {index === 0 ? null : "\n"}
      <span className="workflow-sheet__line">{line}</span>
    </Fragment>
  ));
}

function DeclarationView(props: { readonly declaration: WorkflowFoundDefinition["declaration"] }) {
  const { declaration } = props;
  if (declaration.status === "invalid") {
    return <OctantAlert tone="danger">{declaration.message}</OctantAlert>;
  }
  if (declaration.status === "withheld") {
    return (
      <p className="workflow-sheet__note">
        The file holds something that looks like a secret, so it was never described.
      </p>
    );
  }
  if (declaration.status === "not-described") {
    return <p className="workflow-sheet__note">{NOT_DESCRIBED_WORDS[declaration.reason]}</p>;
  }
  const body = declaration.declaration;
  const record = isRecord(body) ? body : undefined;
  return (
    <div className="workflow-sheet__declaration">
      {record !== undefined && "input" in record ? (
        <WorkflowCodeBlock label="Input schema" text={displayJson(record.input)} />
      ) : null}
      {record !== undefined && "output" in record ? (
        <WorkflowCodeBlock label="Output schema" text={displayJson(record.output)} />
      ) : null}
      {record !== undefined && isRecord(record.models) ? (
        <p className="workflow-sheet__note">
          {`Declared models: ${Object.keys(record.models).join(", ") || "none"}`}
        </p>
      ) : null}
      {record === undefined ? (
        <WorkflowCodeBlock label="Declaration" text={displayJson(body)} />
      ) : null}
      <p className="workflow-sheet__digest">
        Declaration digest <WorkflowDigest value={declaration.digest} />
      </p>
    </div>
  );
}
