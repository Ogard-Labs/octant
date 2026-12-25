import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import type {
  NativeHarnessRoutingConfiguration,
  NativeHarnessSlot,
  ProviderInstanceId,
  ProviderModelId,
  ProviderReadiness,
} from "@octant/contracts";
import {
  MAX_REVIEW_FLOW_NAME_LENGTH,
  MAX_REVIEW_FLOW_WHEN_LENGTH,
  type ReviewFlow,
  type ReviewFlowOtherCheck,
  type ReviewFlowStage,
  type ReviewFlowsPlace,
} from "@octant/contracts/review-flows";
import type { PickerGroup } from "@octant/domain";
import { modelRoleNamesFor } from "@octant/domain/model-role-names";
import {
  defaultReviewFlow,
  reviewFlowsBlockLength,
  reviewFlowsBounds,
} from "@octant/domain/review-flows-policy";
import { looksLikeSecret } from "@octant/domain/secret-shaped-text-policy";
import { ModelRoleRemovalConfirm } from "../harness/ModelRoleRemovalConfirm";
import { isOwnModelRole, rolePresentationIn } from "../harness/modelRoles";
import {
  modelRoleRoutingOutcomeMessage,
  type ModelRoleRouting,
} from "../harness/useModelRoleRouting";
import type { ModelToolVerification } from "../providers/useProviderController";
import {
  INSTRUCTIONS_READ_ONLY_NOTE,
  INSTRUCTIONS_SECRET_WARNING,
} from "../settings/OctantInstructionsSettings";
import {
  SettingsAddRow,
  SettingsEmptyRow,
  SettingsSection,
  SettingsSkeletonRows,
  revealSettingsAncestors,
  useRevealedFocus,
} from "../settings/primitives";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantBadge } from "../ui/base/OctantBadge";
import { OctantButton, octantButtonClassName } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantField, OctantFieldError, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantMenu } from "../ui/base/OctantMenu";
import { ChevronRight, Ellipsis } from "../ui/icons";
import { ReviewFlowLimits } from "./ReviewFlowLimits";
import { ReviewFlowStageBox, stageName } from "./ReviewFlowStageBox";
import {
  ReviewFlowStageEditor,
  type NewStageRole,
  type StageProblem,
} from "./ReviewFlowStageEditor";
import {
  EXAMPLE_REVIEW_FLOWS,
  addFlow,
  addOtherCheck,
  addStageBeside,
  addStep,
  canMoveStage,
  deleteFlow,
  makeDefaultFlow,
  moveFlow,
  moveOtherCheck,
  moveStage,
  removeOtherCheck,
  removeStage,
  renameFlow,
  replaceOtherCheck,
  replaceStage,
  roleUse,
  sameStagePlace,
  stageAt,
  stageDoneBy,
  stagePlaceKey,
  stageWithName,
  stageWithNote,
  withBound,
  withExampleFlows,
  withUseFlowsIn,
  type RoleUse,
  type StagePlace,
} from "./reviewFlowEdits";
import {
  REVIEW_FLOWS_STALE_MESSAGE,
  type ReviewFlowsEdit,
  type ReviewFlowsRecord,
} from "./useReviewFlowsRecord";
import "./review-flows.css";

const SECTION_NOTE =
  "Which checks a change gets, and which role does each. Coordinators and their workers follow them as guidance.";
const OUTSIDE_LABEL = "Outside the flows";
const AGENTS_SETTING_ID = "subagent-creation-posture";
const numberFormat = new Intl.NumberFormat("en-US");

type FlowStagePlace = Extract<StagePlace, { kind: "stage" }>;

/** A value as a quoted string in a selector, whatever a person typed into it. */
function quoted(value: string): string {
  return `"${value.replace(/["\\]/g, "\\$&")}"`;
}

/**
 * Where the person made the change a problem answers. A problem is said
 * there, under the field the host named when it named one, because that is
 * where the person is looking: a name another flow already has is a problem
 * with the name just typed, whichever of the two flows the host points at.
 */
type ProblemOrigin =
  | { readonly kind: "flow-form" }
  | { readonly kind: "flow"; readonly flow: number }
  | { readonly kind: "stage" }
  | { readonly kind: "flows" }
  | { readonly kind: "other-checks" }
  | { readonly kind: "limits" };

interface ShownProblem {
  readonly origin: ProblemOrigin;
  readonly message: string;
  readonly at: ReviewFlowsPlace | undefined;
}

interface OpenStage {
  readonly place: StagePlace;
  /** Counts the stages opened, so a stage opened anew starts with fresh fields. */
  readonly session: number;
  /** Just added: its name is ready to type over. */
  readonly fresh: boolean;
}

interface FlowDraft {
  readonly at: number | "new";
  readonly name: string;
  readonly when: string;
}

export interface ReviewFlowsSectionProps {
  readonly flows: ReviewFlowsRecord;
  /** The model roles' record, shared with Model roles on the same page. */
  readonly routing: ModelRoleRouting;
  readonly hostId: string;
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly readiness?: ReadonlyMap<string, ProviderReadiness>;
  readonly onVerifyTools?: (
    providerInstanceId: ProviderInstanceId,
    modelId: ProviderModelId,
  ) => Promise<ModelToolVerification>;
  /** Whether threads may start agents on this computer. Undefined while that is not known. */
  readonly agentsOn: boolean | undefined;
  readonly focusedSetting?: string | undefined;
}

function stageText(stage: ReviewFlowStage, roleName: (id: string) => string): string {
  if (stage.kind === "lead-check") return `${stage.name} (the lead thread)`;
  return `${stageName(stage)} (${roleName(String(stage.modelRole))})`;
}

/** A flow's stages in words, as the examples' preview lists them. */
function flowStagesText(flow: ReviewFlow, roleName: (id: string) => string): string {
  return flow.steps
    .map((step) => step.map((stage) => stageText(stage, roleName)).join(" beside "))
    .join(", ");
}

/**
 * Settings › Orchestration › Review flows: the stages a kind of change goes
 * through and the model role that does each. Every edit saves the whole
 * document through the flows' one versioned command; a role's models are
 * saved through the model roles' own.
 */
export function ReviewFlowsSection(props: ReviewFlowsSectionProps) {
  const { flows, routing } = props;
  const editorId = useId();
  const formId = useId();
  const root = useRef<HTMLElement>(null);
  const landing = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<OpenStage>();
  const sessions = useRef(0);
  const [problem, setProblem] = useState<ShownProblem>();
  const [notice, setNotice] = useState<string>();
  const [draft, setDraft] = useState<FlowDraft>();
  const [examples, setExamples] = useState(false);
  const [deleting, setDeleting] = useState<number>();
  const [roleMessage, setRoleMessage] = useState<string>();
  const [removingRole, setRemovingRole] = useState<{
    readonly label: string;
    readonly flows: ReadonlyArray<string>;
    readonly configuration: NativeHarnessRoutingConfiguration;
  }>();
  // Where focus goes once the next change is drawn: the first of these that
  // is there and can take it. A stage that closes hands focus to its box.
  const focusNext = useRef<ReadonlyArray<string>>([]);
  useEffect(() => {
    if (focusNext.current.length === 0) return;
    for (const selector of focusNext.current) {
      const element = root.current?.querySelector<HTMLElement>(selector);
      if (element === null || element === undefined) continue;
      if (element instanceof HTMLButtonElement && element.disabled) continue;
      focusNext.current = [];
      element.focus();
      return;
    }
  });
  const ready = flows.status === "ready" && routing.status === "ready";
  useRevealedFocus(landing, props.focusedSetting === "review-flows" && ready);

  const view = flows.view;
  const settings = routing.settings;
  if (flows.status === "absent") return null;
  if (flows.status === "error" || routing.status === "error") {
    // Model roles says its own failure in its section; here it is said once
    // more only as the reason there are no flows to show.
    return (
      <section aria-label="Review flows" className="review-flows">
        <SettingsSection description={SECTION_NOTE} title="Review flows">
          <OctantAlert tone="danger">
            {flows.status === "error"
              ? (flows.error ?? "Review flows could not be read.")
              : "Review flows need the model roles, which could not be read."}
          </OctantAlert>
        </SettingsSection>
      </section>
    );
  }
  if (!ready || view === undefined || settings === undefined) {
    // The heading stands where it will, so nothing below it moves when the flows arrive.
    return (
      <section aria-label="Review flows" className="review-flows">
        <SettingsSection description={SECTION_NOTE} title="Review flows">
          <SettingsSkeletonRows label="Loading review flows…" />
        </SettingsSection>
      </section>
    );
  }

  const document = flows.document;
  const canChange = view.canChange;
  const configuration = routing.pending?.configuration ?? settings.configuration;
  const roleNames = modelRoleNamesFor(configuration);
  const roleLabel = (id: string) => roleNames(id) ?? id;
  const marked = defaultReviewFlow(document);
  const bounds = reviewFlowsBounds(document);
  const size = reviewFlowsBlockLength(document, roleNames);

  /** The setting that lets threads start agents is a row of Agents, further down this page. */
  const openAgentsSetting = () => {
    const row = root.current?.parentElement?.querySelector<HTMLElement>(
      `[data-setting-id="${AGENTS_SETTING_ID}"]`,
    );
    if (row === null || row === undefined) return;
    revealSettingsAncestors(row);
    const control = row.querySelector<HTMLElement>("button, input") ?? row;
    control.focus();
    control.scrollIntoView?.({ block: "center" });
  };
  const focusAfter = (...selectors: ReadonlyArray<string>) => {
    focusNext.current = selectors;
  };
  const boxSelector = (place: StagePlace) => `[data-stage="${stagePlaceKey(place)}"]`;

  /** Saves one edit and says what came of it where the person made it. */
  const apply = async (edit: ReviewFlowsEdit, origin: ProblemOrigin): Promise<boolean> => {
    setProblem(undefined);
    setNotice(undefined);
    const outcome = await flows.save(edit, roleNames);
    if (outcome.kind === "saved" || outcome.kind === "unchanged") return true;
    if (outcome.kind === "stale") {
      setNotice(REVIEW_FLOWS_STALE_MESSAGE);
      setOpen(undefined);
      setDraft(undefined);
      return false;
    }
    if (outcome.kind === "failed") {
      setNotice(outcome.message);
      return false;
    }
    setProblem({ origin, message: outcome.message, at: outcome.at });
    return false;
  };
  const problemAt = (kind: ProblemOrigin["kind"], flow?: number): string | undefined =>
    problem !== undefined &&
    problem.origin.kind === kind &&
    (problem.origin.kind !== "flow" || problem.origin.flow === flow)
      ? problem.message
      : undefined;

  const openStage = (place: StagePlace, fresh = false) => {
    sessions.current += 1;
    setOpen({ place, session: sessions.current, fresh });
    setRoleMessage(undefined);
    if (problem?.origin.kind === "stage") setProblem(undefined);
  };
  const closeStage = () => {
    if (open === undefined) return;
    focusAfter(boxSelector(open.place));
    setOpen(undefined);
    if (problem?.origin.kind === "stage") setProblem(undefined);
  };
  const onEscape = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented || open === undefined) return;
    // A menu or a list opened from here is drawn outside this element, and
    // its Escape closes it, not the stage.
    const target = event.target;
    if (!(target instanceof HTMLElement) || !event.currentTarget.contains(target)) return;
    event.preventDefault();
    event.stopPropagation();
    closeStage();
  };

  /** A change that moves the opened stage: shown at once, and put back if it is refused. */
  const applyMoving = async (
    next: { readonly document: ReviewFlowsEdit; readonly place: StagePlace | undefined },
    focus: ReadonlyArray<string>,
    fresh = false,
  ) => {
    const before = open;
    if (next.place === undefined) setOpen(undefined);
    else if (fresh) openStage(next.place, true);
    else if (before !== undefined) setOpen({ ...before, place: next.place, fresh: false });
    focusAfter(...focus);
    const saved = await apply(next.document, { kind: "stage" });
    if (!saved) {
      focusNext.current = [];
      setOpen(before);
    }
  };

  const saveRoleModels = async (configurationNext: NativeHarnessRoutingConfiguration) => {
    setRoleMessage(undefined);
    const outcome = await routing.commit({ configuration: configurationNext });
    setRoleMessage(modelRoleRoutingOutcomeMessage(outcome));
    return outcome;
  };
  const withSlot = (
    id: string,
    next: NativeHarnessSlot | undefined,
  ): NativeHarnessRoutingConfiguration => ({
    ...configuration,
    slots: [
      ...configuration.slots.filter((slot) => String(slot.id) !== id),
      ...(next === undefined ? [] : [next]),
    ],
  });
  const changeRoleModels = (roleId: string, next: NativeHarnessSlot | undefined) => {
    // A role of the person's own goes with its last model, and this stage
    // names it, so the removal is confirmed with the flows it leaves.
    if (next === undefined && isOwnModelRole(roleId)) {
      const use = roleUse(document, roleId);
      setRemovingRole({
        label: rolePresentationIn(configuration, roleId).label,
        flows: [...use.flows, ...(use.otherChecks ? [OUTSIDE_LABEL] : [])],
        configuration: withSlot(roleId, next),
      });
      return;
    }
    void saveRoleModels(withSlot(roleId, next));
  };

  const stageProblem = (place: StagePlace): StageProblem | undefined => {
    if (problem === undefined || problem.origin.kind !== "stage") return undefined;
    const at = problem.at;
    const field =
      at !== undefined && (at.kind === "stage" || at.kind === "other-check") ? at.field : undefined;
    // A field the host named on another stage is not this stage's field.
    const here =
      at === undefined ||
      (at.kind === "stage" &&
        place.kind === "stage" &&
        at.flow === place.flow &&
        at.step === place.step &&
        at.stage === place.stage) ||
      (at.kind === "other-check" && place.kind === "other-check");
    return { field: here ? field : undefined, message: problem.message };
  };

  const usedElsewhere = (roleId: string | undefined, flowName: string | undefined): RoleUse => {
    if (roleId === undefined) return { flows: [], otherChecks: false };
    const use = roleUse(document, roleId);
    return flowName === undefined
      ? { flows: use.flows, otherChecks: false }
      : { flows: use.flows.filter((name) => name !== flowName), otherChecks: use.otherChecks };
  };

  const newRole = async (
    role: NewStageRole,
    name: (modelRole: NewStageRole["slot"]["id"]) => ReviewFlowsEdit,
  ): Promise<string | undefined> => {
    const outcome = await routing.commit({
      configuration: { ...configuration, slots: [...configuration.slots, role.slot] },
    });
    if (outcome.kind === "busy") return "Another change is being saved. Try again.";
    const refused = modelRoleRoutingOutcomeMessage(outcome);
    if (refused !== undefined) return refused;
    await apply(name(role.slot.id), { kind: "stage" });
    return undefined;
  };

  const editorFor = (input: {
    readonly place: StagePlace;
    readonly stage: ReviewFlowStage;
    readonly when?: string;
    readonly flowName: string | undefined;
    readonly actions: ReactNode;
    readonly onName: (name: string) => ReviewFlowsEdit;
    readonly onNote: (note: string) => ReviewFlowsEdit;
    readonly onWhen: (when: string) => ReviewFlowsEdit;
    readonly onDoneBy: (stage: ReviewFlowStage) => ReviewFlowsEdit;
  }) => {
    if (open === undefined) return null;
    const { stage } = input;
    const roleId = stage.kind === "lead-check" ? undefined : String(stage.modelRole);
    return (
      <ReviewFlowStageEditor
        actions={input.actions}
        canChange={canChange}
        configuration={configuration}
        focusName={open.fresh}
        groups={props.groups}
        hostId={props.hostId}
        id={editorId}
        key={open.session}
        onClose={closeStage}
        onDoneBy={(doneBy) =>
          void apply(input.onDoneBy(stageDoneBy(stage, doneBy)), { kind: "stage" })
        }
        onName={(name) => void apply(input.onName(name), { kind: "stage" })}
        onNewRole={(role) =>
          newRole(role, (modelRole) =>
            input.onDoneBy(stageDoneBy(stage, { kind: "role", modelRole })),
          )
        }
        onNote={(note) => void apply(input.onNote(note), { kind: "stage" })}
        onRoleModels={changeRoleModels}
        onWhen={(when) => void apply(input.onWhen(when), { kind: "stage" })}
        problem={stageProblem(input.place)}
        roleMessage={roleMessage}
        rolesBusy={routing.pending !== undefined}
        saving={flows.saving}
        stage={stage}
        usedIn={usedElsewhere(roleId, input.flowName)}
        version={view.version}
        {...(input.when === undefined ? {} : { when: input.when })}
        {...(props.readiness === undefined ? {} : { readiness: props.readiness })}
        {...(props.onVerifyTools === undefined ? {} : { onVerifyTools: props.onVerifyTools })}
      />
    );
  };

  const action = (input: {
    readonly id: string;
    readonly label: string;
    readonly spoken: string;
    readonly disabled?: boolean;
    readonly onPress: () => void;
  }) => (
    <OctantButton
      aria-label={input.spoken}
      data-action={input.id}
      disabled={input.disabled === true}
      key={input.id}
      onClick={input.onPress}
      size="sm"
      variant="ghost"
    >
      {input.label}
    </OctantButton>
  );
  const actionSelector = (id: string) => `[id=${quoted(editorId)}] [data-action="${id}"]`;

  const flowStageActions = (place: FlowStagePlace, stage: ReviewFlowStage) => {
    const name = stageName(stage);
    const move = (by: -1 | 1, id: string) => {
      const next = moveStage(document, place, by);
      void applyMoving(
        { document: (stored) => moveStage(stored, place, by).document, place: next.place },
        [actionSelector(id), boxSelector(next.place)],
      );
    };
    return [
      action({
        id: "move-earlier",
        label: "Move earlier",
        spoken: `Move ${name} earlier`,
        disabled: !canMoveStage(document, place, -1),
        onPress: () => move(-1, "move-earlier"),
      }),
      action({
        id: "move-later",
        label: "Move later",
        spoken: `Move ${name} later`,
        disabled: !canMoveStage(document, place, 1),
        onPress: () => move(1, "move-later"),
      }),
      action({
        id: "add-stage",
        label: "Add stage",
        spoken: `Add a stage after ${name}`,
        onPress: () => {
          const next = addStep(document, place.flow, place.step);
          void applyMoving(
            {
              document: (stored) => addStep(stored, place.flow, place.step).document,
              place: next.place,
            },
            [],
            true,
          );
        },
      }),
      ...(stage.kind === "build"
        ? []
        : [
            action({
              id: "add-beside",
              label: "Add beside",
              spoken: `Add a stage beside ${name}`,
              onPress: () => {
                const next = addStageBeside(document, place);
                void applyMoving(
                  {
                    document: (stored) => addStageBeside(stored, place).document,
                    place: next.place,
                  },
                  [],
                  true,
                );
              },
            }),
            action({
              id: "remove",
              label: "Remove",
              spoken: `Remove ${name}`,
              onPress: () =>
                void applyMoving(
                  { document: (stored) => removeStage(stored, place), place: undefined },
                  [`[data-add-stage="${String(place.flow)}"]`],
                ),
            }),
          ]),
    ];
  };

  const moveFlowBy = (at: number, by: -1 | 1) => {
    // The stage that is open is known by its place, which a moved flow changes.
    setOpen(undefined);
    void apply((stored) => moveFlow(stored, at, by), { kind: "flow", flow: at + by });
  };

  /** Whether the form holds words the stored flow does not. */
  const draftChanged = (current: FlowDraft) => {
    const flow = current.at === "new" ? undefined : document.flows[current.at];
    return (
      flow === undefined || flow.name !== current.name.trim() || flow.when !== current.when.trim()
    );
  };
  const saveDraft = async (current: FlowDraft) => {
    if (!draftChanged(current)) return;
    const text = { name: current.name.trim(), when: current.when.trim() };
    const at = current.at;
    const saved = await apply(
      (stored) => (at === "new" ? addFlow(stored, text) : renameFlow(stored, at, text)),
      { kind: "flow-form" },
    );
    if (!saved) return;
    focusAfter(
      at === "new"
        ? "[data-add-flow]"
        : `button[aria-label=${quoted(`More actions for ${text.name}`)}]`,
    );
    setDraft(undefined);
  };
  const cancelDraft = (current: FlowDraft) => {
    const flow = current.at === "new" ? undefined : document.flows[current.at];
    focusAfter(
      flow === undefined
        ? "[data-add-flow]"
        : `button[aria-label=${quoted(`More actions for ${flow.name}`)}]`,
    );
    if (problem?.origin.kind === "flow-form") setProblem(undefined);
    setDraft(undefined);
  };

  const flowForm = (current: FlowDraft, label: string, nameId: string | undefined) => {
    const formProblem = problemAt("flow-form");
    const at = problem?.origin.kind === "flow-form" ? problem.at : undefined;
    const onWhen = at?.kind === "flow" && at.field === "when";
    const secret = looksLikeSecret(current.when);
    const whenNotes = [
      formProblem !== undefined && onWhen ? `${formId}-when-problem` : undefined,
      secret ? `${formId}-when-secret` : undefined,
    ].filter((entry) => entry !== undefined);
    return (
      <div
        aria-label={label}
        className="review-flow__form"
        onKeyDown={(event) => {
          if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
            event.preventDefault();
            void saveDraft(current);
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            cancelDraft(current);
          }
        }}
        role="group"
      >
        {/* The flow keeps its name for whoever asks what this group is. */}
        {nameId === undefined ? null : (
          <span hidden id={nameId}>
            {label}
          </span>
        )}
        <OctantField>
          <OctantFieldLabel htmlFor={`${formId}-name`}>Name</OctantFieldLabel>
          <OctantInput
            {...(formProblem !== undefined && !onWhen
              ? { "aria-describedby": `${formId}-name-problem`, "aria-invalid": true }
              : {})}
            autoFocus
            id={`${formId}-name`}
            maxLength={MAX_REVIEW_FLOW_NAME_LENGTH}
            onChange={(event) => setDraft({ ...current, name: event.currentTarget.value })}
            value={current.name}
          />
          {formProblem === undefined || onWhen ? null : (
            <OctantFieldError id={`${formId}-name-problem`}>{formProblem}</OctantFieldError>
          )}
        </OctantField>
        <OctantField className="review-flow__field--wide">
          <OctantFieldLabel htmlFor={`${formId}-when`}>When</OctantFieldLabel>
          <OctantInput
            {...(whenNotes.length === 0 ? {} : { "aria-describedby": whenNotes.join(" ") })}
            aria-invalid={formProblem !== undefined && onWhen ? true : undefined}
            id={`${formId}-when`}
            maxLength={MAX_REVIEW_FLOW_WHEN_LENGTH}
            onChange={(event) => setDraft({ ...current, when: event.currentTarget.value })}
            value={current.when}
          />
          {formProblem === undefined || !onWhen ? null : (
            <OctantFieldError id={`${formId}-when-problem`}>{formProblem}</OctantFieldError>
          )}
          {secret ? (
            <OctantAlert id={`${formId}-when-secret`} tone="warning">
              {INSTRUCTIONS_SECRET_WARNING}
            </OctantAlert>
          ) : null}
        </OctantField>
        <div className="review-flow__form-actions settings-view__actions">
          <OctantButton
            disabled={!draftChanged(current)}
            onClick={() => void saveDraft(current)}
            size="sm"
            variant="secondary"
          >
            {current.at === "new" ? "Add flow" : "Save"}
          </OctantButton>
          <OctantButton onClick={() => cancelDraft(current)} size="sm" variant="ghost">
            Cancel
          </OctantButton>
        </div>
      </div>
    );
  };

  const flowBlock = (flow: ReviewFlow, at: number) => {
    const openPlace =
      open?.place.kind === "stage" && open.place.flow === at ? open.place : undefined;
    const openedStage = openPlace === undefined ? undefined : stageAt(document, openPlace);
    const nameId = `${formId}-flow-${String(at)}`;
    const menuLabel = `More actions for ${flow.name}`;
    return (
      <div aria-labelledby={nameId} className="review-flow" key={at} role="group">
        {draft?.at === at ? (
          flowForm(draft, `Rename ${flow.name}`, nameId)
        ) : (
          <div className="review-flow__head">
            <span className="setrow-label review-flow__name" id={nameId}>
              {flow.name}
            </span>
            {flow === marked ? <OctantBadge variant="secondary">Default</OctantBadge> : null}
            <span className="review-flow__when">{flow.when}</span>
            {canChange ? (
              <span className="review-flow__menu">
                <OctantMenu
                  actions={[
                    {
                      label: "Rename",
                      onSelect: () => {
                        setProblem(undefined);
                        setDraft({ at, name: flow.name, when: flow.when });
                      },
                    },
                    {
                      label: "Make default",
                      disabled: flow === marked,
                      onSelect: () =>
                        void apply((stored) => makeDefaultFlow(stored, at), {
                          kind: "flow",
                          flow: at,
                        }),
                    },
                    {
                      label: "Move up",
                      disabled: at === 0,
                      onSelect: () => moveFlowBy(at, -1),
                    },
                    {
                      label: "Move down",
                      disabled: at === document.flows.length - 1,
                      onSelect: () => moveFlowBy(at, 1),
                    },
                    { label: "Delete…", destructive: true, onSelect: () => setDeleting(at) },
                  ]}
                  align="end"
                  items={[]}
                  onValueChange={() => undefined}
                  selectionMode="action"
                  trigger={<Ellipsis aria-hidden="true" size={16} />}
                  triggerClassName={octantButtonClassName({ variant: "ghost", size: "icon" })}
                  triggerLabel={menuLabel}
                  triggerTooltip="More actions"
                  value=""
                />
              </span>
            ) : null}
          </div>
        )}
        <ol aria-label={`${flow.name} stages`} className="review-flow__strip">
          {flow.steps.map((step, stepAt) => (
            // A step has no name of its own; its place in the order is what it is.
            <li className="review-flow__step" key={stepAt}>
              {stepAt === 0 ? null : (
                <span aria-hidden="true" className="review-flow__chevron">
                  <ChevronRight size={16} />
                </span>
              )}
              <div className="review-flow__column">
                {step.map((stage, stageAtStep) => {
                  const place: FlowStagePlace = {
                    kind: "stage",
                    flow: at,
                    step: stepAt,
                    stage: stageAtStep,
                  };
                  const selected = sameStagePlace(open?.place, place);
                  return (
                    <ReviewFlowStageBox
                      configuration={configuration}
                      controls={editorId}
                      groups={props.groups}
                      key={stageAtStep}
                      onPress={() => (selected ? closeStage() : openStage(place))}
                      placeKey={stagePlaceKey(place)}
                      selected={selected}
                      stage={stage}
                    />
                  );
                })}
              </div>
            </li>
          ))}
          {canChange ? (
            <li className="review-flow__step review-flow__step--add settings-view__actions">
              <OctantButton
                aria-label={`Add a stage to ${flow.name}`}
                data-add-stage={String(at)}
                onClick={() => {
                  const next = addStep(document, at);
                  const before = open;
                  openStage(next.place, true);
                  void apply((stored) => addStep(stored, at).document, {
                    kind: "flow",
                    flow: at,
                  }).then((saved) => {
                    if (!saved) setOpen(before);
                  });
                }}
                size="sm"
                variant="secondary"
              >
                Add stage
              </OctantButton>
            </li>
          ) : null}
        </ol>
        {problemAt("flow", at) === undefined ? null : (
          <OctantFieldError className="review-flows__problem">
            {problemAt("flow", at)}
          </OctantFieldError>
        )}
        {openPlace === undefined || openedStage === undefined
          ? null
          : editorFor({
              place: openPlace,
              stage: openedStage,
              flowName: flow.name,
              actions: flowStageActions(openPlace, openedStage),
              onName: (name) => (stored) => {
                const current = stageAt(stored, openPlace);
                return current === undefined
                  ? stored
                  : replaceStage(stored, openPlace, stageWithName(current, name));
              },
              onNote: (note) => (stored) => {
                const current = stageAt(stored, openPlace);
                return current === undefined
                  ? stored
                  : replaceStage(stored, openPlace, stageWithNote(current, note));
              },
              onWhen: () => (stored) => stored,
              onDoneBy: (next) => (stored) => replaceStage(stored, openPlace, next),
            })}
      </div>
    );
  };

  const checkBlock = (check: ReviewFlowOtherCheck, at: number) => {
    const place: StagePlace = { kind: "other-check", otherCheck: at };
    const selected = sameStagePlace(open?.place, place);
    const stage: ReviewFlowStage = {
      kind: "role-check",
      name: check.name,
      modelRole: check.modelRole,
    };
    const replace =
      (change: (current: ReviewFlowOtherCheck) => ReviewFlowOtherCheck): ReviewFlowsEdit =>
      (stored) => {
        const current = stored.otherChecks[at];
        return current === undefined ? stored : replaceOtherCheck(stored, at, change(current));
      };
    const move = (by: -1 | 1, id: string) => {
      const next: StagePlace = { kind: "other-check", otherCheck: at + by };
      void applyMoving({ document: (stored) => moveOtherCheck(stored, at, by), place: next }, [
        actionSelector(id),
        boxSelector(next),
      ]);
    };
    return (
      <div className="review-flows__check" key={at}>
        <div className="review-flows__check-row">
          <ReviewFlowStageBox
            configuration={configuration}
            controls={editorId}
            groups={props.groups}
            onPress={() => (selected ? closeStage() : openStage(place))}
            placeKey={stagePlaceKey(place)}
            selected={selected}
            stage={stage}
          />
          <span className="review-flows__check-when">{check.when}</span>
        </div>
        {selected
          ? editorFor({
              place,
              stage,
              when: check.when,
              flowName: undefined,
              actions: [
                action({
                  id: "move-up",
                  label: "Move up",
                  spoken: `Move ${check.name} up`,
                  disabled: at === 0,
                  onPress: () => move(-1, "move-up"),
                }),
                action({
                  id: "move-down",
                  label: "Move down",
                  spoken: `Move ${check.name} down`,
                  disabled: at === document.otherChecks.length - 1,
                  onPress: () => move(1, "move-down"),
                }),
                action({
                  id: "remove",
                  label: "Remove",
                  spoken: `Remove ${check.name}`,
                  onPress: () =>
                    void applyMoving(
                      { document: (stored) => removeOtherCheck(stored, at), place: undefined },
                      ["[data-add-check]"],
                    ),
                }),
              ],
              onName: (name) => replace((current) => ({ ...current, name })),
              onNote: () => (stored) => stored,
              onWhen: (when) => replace((current) => ({ ...current, when })),
              onDoneBy: (next) =>
                replace((current) =>
                  next.kind === "role-check" ? { ...current, modelRole: next.modelRole } : current,
                ),
            })
          : null}
      </div>
    );
  };

  const deletingFlow = deleting === undefined ? undefined : document.flows[deleting];
  const flowsProblem = problemAt("flows");
  const checksProblem = problemAt("other-checks");
  const flowsRefusal =
    flowsProblem === undefined ? null : (
      <OctantFieldError className="review-flows__refusal">{flowsProblem}</OctantFieldError>
    );
  const addFlowButton = (
    <OctantButton
      data-add-flow=""
      onClick={() => {
        setProblem(undefined);
        setDraft({ at: "new", name: "", when: "" });
      }}
      size="sm"
      variant="secondary"
    >
      Add flow
    </OctantButton>
  );

  return (
    <section aria-label="Review flows" className="review-flows" ref={root}>
      <SettingsSection
        {...(size * 2 > bounds.blockCharacters
          ? {
              badge: (
                <span className="review-flows__size">
                  {numberFormat.format(size)} of {numberFormat.format(bounds.blockCharacters)}{" "}
                  characters
                </span>
              ),
            }
          : {})}
        description={SECTION_NOTE}
        title="Review flows"
      >
        {notice === undefined && canChange && props.agentsOn !== false ? null : (
          <div className="review-flows__notices">
            {notice === undefined ? null : (
              <OctantAlert role="status" tone="warning">
                {notice}
              </OctantAlert>
            )}
            {canChange ? null : (
              <OctantAlert tone="neutral">{INSTRUCTIONS_READ_ONLY_NOTE}</OctantAlert>
            )}
            {props.agentsOn === false ? (
              <OctantAlert
                action={
                  <OctantButton onClick={openAgentsSetting} size="sm" variant="secondary">
                    Open Agents
                  </OctantButton>
                }
                tone="warning"
              >
                Agents are off, so checks by a role do not run.
              </OctantAlert>
            ) : null}
          </div>
        )}
        <div
          aria-label="Flows"
          className="setgroup review-flows__flows"
          data-focused={props.focusedSetting === "review-flows" ? "true" : "false"}
          data-setting-id="review-flows"
          onKeyDown={onEscape}
          ref={landing}
          role="group"
          tabIndex={-1}
        >
          {document.flows.length === 0 && draft?.at !== "new" ? (
            <SettingsEmptyRow
              {...(canChange
                ? {
                    action: (
                      <span className="settings-view__actions">
                        <OctantButton onClick={() => setExamples(true)} size="sm" variant="ghost">
                          Start from examples…
                        </OctantButton>
                        {addFlowButton}
                      </span>
                    ),
                  }
                : {})}
            >
              No flows yet.
            </SettingsEmptyRow>
          ) : null}
          {document.flows.map(flowBlock)}
          {draft?.at === "new" ? (
            <div className="review-flow">{flowForm(draft, "New flow", undefined)}</div>
          ) : null}
          {canChange && document.flows.length > 0 && draft?.at !== "new" ? (
            <SettingsAddRow>
              {flowsRefusal}
              {addFlowButton}
            </SettingsAddRow>
          ) : (
            flowsRefusal
          )}
        </div>
        {document.flows.length === 0 && document.otherChecks.length === 0 ? null : (
          <div
            aria-label={OUTSIDE_LABEL}
            className="setgroup review-flows__outside"
            onKeyDown={onEscape}
            role="group"
          >
            <div className="review-flows__group-head">
              <span className="setrow-label">{OUTSIDE_LABEL}</span>
              <p className="setrow-hint">Used when one applies, whatever the flow.</p>
            </div>
            {document.otherChecks.length === 0 ? (
              <SettingsEmptyRow>No checks outside the flows yet.</SettingsEmptyRow>
            ) : null}
            {document.otherChecks.map(checkBlock)}
            {canChange ? (
              <SettingsAddRow>
                {checksProblem === undefined ? null : (
                  <OctantFieldError className="review-flows__refusal">
                    {checksProblem}
                  </OctantFieldError>
                )}
                <OctantButton
                  data-add-check=""
                  onClick={() => {
                    const next = addOtherCheck(document);
                    const before = open;
                    openStage(next.place, true);
                    void apply((stored) => addOtherCheck(stored).document, {
                      kind: "other-checks",
                    }).then((saved) => {
                      if (!saved) setOpen(before);
                    });
                  }}
                  size="sm"
                  variant="secondary"
                >
                  Add check
                </OctantButton>
              </SettingsAddRow>
            ) : null}
          </div>
        )}
        <ReviewFlowLimits
          canChange={canChange}
          document={document}
          focusedSetting={props.focusedSetting}
          onBound={(bound, value) =>
            void apply((stored) => withBound(stored, bound, value), { kind: "limits" })
          }
          onUseIn={(useIn) =>
            void apply((stored) => withUseFlowsIn(stored, useIn), { kind: "limits" })
          }
          problem={problemAt("limits")}
          saving={flows.saving}
        />
      </SettingsSection>
      {examples ? (
        <OctantConfirmDialog
          confirmLabel="Use these flows"
          details={
            <ul aria-label="Example flows" className="review-flows-examples">
              {EXAMPLE_REVIEW_FLOWS.map((flow) => (
                <li className="review-flows-examples__flow" key={flow.name}>
                  <span>
                    <strong>{flow.name}</strong>
                    {flow.default === true ? " (default)" : ""}: {flow.when}
                  </span>
                  <span className="oct-meta">{flowStagesText(flow, roleLabel)}</span>
                </li>
              ))}
            </ul>
          }
          onCancel={() => setExamples(false)}
          onConfirm={() => {
            setExamples(false);
            void apply(withExampleFlows, { kind: "flows" });
          }}
          title="Use these example flows?"
        >
          Nothing is saved until you choose Use these flows. You can change any flow afterwards.
        </OctantConfirmDialog>
      ) : null}
      {deleting === undefined || deletingFlow === undefined ? null : (
        <OctantConfirmDialog
          confirmLabel="Delete flow"
          destructive
          onCancel={() => setDeleting(undefined)}
          onConfirm={() => {
            setDeleting(undefined);
            setOpen(undefined);
            setDraft(undefined);
            void apply((stored) => deleteFlow(stored, deleting), { kind: "flows" });
          }}
          title={`Delete ${deletingFlow.name}?`}
        >
          Its stages go with it. The model roles they name stay as they are.
        </OctantConfirmDialog>
      )}
      {removingRole === undefined ? null : (
        <ModelRoleRemovalConfirm
          flows={removingRole.flows}
          label={removingRole.label}
          onCancel={() => setRemovingRole(undefined)}
          onConfirm={() => {
            setRemovingRole(undefined);
            void saveRoleModels(removingRole.configuration);
          }}
        />
      )}
    </section>
  );
}
