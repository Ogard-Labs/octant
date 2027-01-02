import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  decodeHostId,
  decodeNativeHarnessSlotId,
  type NativeHarnessRoutingConfiguration,
  type NativeHarnessSlot,
  type NativeHarnessSlotCandidate,
  type ProviderInstanceId,
  type ProviderModelId,
  type ProviderReadiness,
} from "@octant/contracts";
import {
  MAX_REVIEW_FLOW_NAME_LENGTH,
  MAX_REVIEW_FLOW_NOTE_LENGTH,
  MAX_REVIEW_FLOW_WHEN_LENGTH,
  type ReviewFlowStage,
} from "@octant/contracts/review-flows";
import type { PickerGroup } from "@octant/domain";
import {
  NEW_MODEL_ROLE_PROBLEM_MESSAGES,
  modelRoleNamesFor,
  newModelRole,
} from "@octant/domain/model-role-names";
import { looksLikeSecret } from "@octant/domain/secret-shaped-text-policy";
import { ModelRoleModels } from "../harness/ModelRoleModels";
import { agentModelGroups } from "../harness/modelRoleOptions";
import { rolePresentationIn } from "../harness/modelRoles";
import { ComposerModelPicker } from "../providers/ComposerModelPicker";
import type { ModelToolVerification } from "../providers/useProviderController";
import { INSTRUCTIONS_SECRET_WARNING } from "../settings/OctantInstructionsSettings";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantField, OctantFieldError, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { ROLE_GONE_LABEL, stageName } from "./ReviewFlowStageBox";
import {
  BUILD_ROLE_OPTIONS,
  checkRoleOptions,
  type RoleUse,
  type StageDoneBy,
} from "./reviewFlowEdits";

const LEAD_CHOICE = "review-flow:lead";
const NEW_ROLE_CHOICE = "review-flow:new-role";

/** A problem with this stage, and the field it is in when the host named one. */
export interface StageProblem {
  readonly field: "name" | "note" | "when" | "modelRole" | undefined;
  readonly message: string;
}

/** A new role as the stage's form made it: the role to save, then name on the stage. */
export interface NewStageRole {
  readonly slot: NativeHarnessSlot;
}

export interface ReviewFlowStageEditorProps {
  readonly id: string;
  readonly stage: ReviewFlowStage;
  /** A check outside the flows has a "when" line, and no note or lead thread. */
  readonly when?: string;
  /** The record's version: an unsaved text is dropped when the record is read again. */
  readonly version: number;
  readonly canChange: boolean;
  readonly configuration: NativeHarnessRoutingConfiguration;
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly hostId: string;
  readonly readiness?: ReadonlyMap<string, ProviderReadiness>;
  readonly onVerifyTools?: (
    providerInstanceId: ProviderInstanceId,
    modelId: ProviderModelId,
  ) => Promise<ModelToolVerification>;
  /** A change to the model roles is on its way. */
  readonly rolesBusy: boolean;
  /** Whether a change to the flows is on its way to the host. */
  readonly saving: boolean;
  /** Where else the stage's role is named. */
  readonly usedIn: RoleUse;
  readonly problem: StageProblem | undefined;
  /** What the last change to the role's models came to, when it was not saved. */
  readonly roleMessage: string | undefined;
  /** A stage just added opens with its name ready to type over. */
  readonly focusName: boolean;
  readonly onName: (name: string) => void;
  readonly onNote: (note: string) => void;
  readonly onWhen: (when: string) => void;
  readonly onDoneBy: (doneBy: StageDoneBy) => void;
  readonly onRoleModels: (roleId: string, slot: NativeHarnessSlot | undefined) => void;
  /** Saves the role, then names it on the stage. Resolves to why it could not, if so. */
  readonly onNewRole: (role: NewStageRole) => Promise<string | undefined>;
  /** Move, add and remove, as the stage's place allows. */
  readonly actions: ReactNode;
  readonly onClose: () => void;
}

/**
 * One line of the person's own text. It is saved when the field is left or
 * Enter is pressed, never on each key, so a half-typed name is not sent. A
 * text the host refused stays in the field with the reason under it.
 */
function TextField(props: {
  readonly label: string;
  readonly value: string;
  readonly version: number;
  readonly maxLength: number;
  readonly readOnly: boolean;
  readonly saving: boolean;
  readonly problem: string | undefined;
  readonly warnsOfSecret?: boolean;
  readonly autoFocus?: boolean;
  readonly className?: string;
  readonly onCommit: (value: string) => void;
}) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(props.value);
  const [seen, setSeen] = useState(props.version);
  if (seen !== props.version) {
    setSeen(props.version);
    setDraft(props.value);
  }
  const focus = props.autoFocus === true;
  useEffect(() => {
    if (!focus) return;
    field.current?.focus();
    field.current?.select();
  }, [focus]);
  const secret = props.warnsOfSecret === true && looksLikeSecret(draft);
  const described = [
    props.problem === undefined ? undefined : `${id}-problem`,
    secret ? `${id}-secret` : undefined,
  ].filter((entry) => entry !== undefined);
  const commit = () => {
    const next = draft.trim();
    if (next !== draft) setDraft(next);
    if (next !== props.value) props.onCommit(next);
  };
  return (
    <OctantField {...(props.className === undefined ? {} : { className: props.className })}>
      <OctantFieldLabel htmlFor={id}>{props.label}</OctantFieldLabel>
      <OctantInput
        {...(described.length === 0 ? {} : { "aria-describedby": described.join(" ") })}
        aria-invalid={props.problem === undefined ? undefined : true}
        data-text-saved={!props.saving && draft === props.value}
        id={id}
        maxLength={props.maxLength}
        onBlur={commit}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
        }}
        readOnly={props.readOnly}
        ref={field}
        value={draft}
      />
      {props.problem === undefined ? null : (
        <OctantFieldError id={`${id}-problem`}>{props.problem}</OctantFieldError>
      )}
      {secret ? (
        <OctantAlert id={`${id}-secret`} tone="warning">
          {INSTRUCTIONS_SECRET_WARNING}
        </OctantAlert>
      ) : null}
    </OctantField>
  );
}

/** Asks for a new role's name and first model. Nothing is saved until Add role. */
function NewRoleForm(props: {
  readonly configuration: NativeHarnessRoutingConfiguration;
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly hostId: string;
  readonly busy: boolean;
  readonly onAdd: (role: NewStageRole) => Promise<string | undefined>;
  readonly onCancel: () => void;
}) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [model, setModel] = useState<NativeHarnessSlotCandidate>();
  const [nameProblem, setNameProblem] = useState<string>();
  const [modelProblem, setModelProblem] = useState<string>();
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    field.current?.focus();
  }, []);
  const groups = agentModelGroups(props.groups);
  const noModels = groups.length === 0;
  const add = async () => {
    const made = newModelRole(name, props.configuration);
    setNameProblem(
      made.status === "refused" ? NEW_MODEL_ROLE_PROBLEM_MESSAGES[made.reason] : undefined,
    );
    setModelProblem(model === undefined ? "Choose the role's first model." : undefined);
    if (made.status === "refused" || model === undefined) return;
    setAdding(true);
    const problem = await props.onAdd({
      slot: { id: decodeNativeHarnessSlotId(made.id), label: made.label, candidates: [model] },
    });
    setAdding(false);
    setModelProblem(problem);
  };
  return (
    <div aria-label="New role" className="review-flow__new-role" role="group">
      <OctantField>
        <OctantFieldLabel htmlFor={`${id}-name`}>Role name</OctantFieldLabel>
        <OctantInput
          {...(nameProblem === undefined ? {} : { "aria-describedby": `${id}-name-problem` })}
          aria-invalid={nameProblem === undefined ? undefined : true}
          id={`${id}-name`}
          onChange={(event) => {
            setName(event.currentTarget.value);
            setNameProblem(undefined);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") void add();
          }}
          ref={field}
          value={name}
        />
        {nameProblem === undefined ? null : (
          <OctantFieldError id={`${id}-name-problem`}>{nameProblem}</OctantFieldError>
        )}
      </OctantField>
      <OctantField>
        <OctantFieldLabel id={`${id}-model`}>Main model</OctantFieldLabel>
        {noModels ? (
          <OctantSelectField
            aria-label="New role, main model"
            className="settings-view__select"
            disabled
            options={[{ id: "none", label: "No model is ready" }]}
            value="none"
          />
        ) : (
          <ComposerModelPicker
            ariaLabel="New role, main model"
            disabled={props.busy || adding}
            groups={groups}
            menuSide="bottom"
            onSelect={(selection) => {
              setModel({
                hostId: decodeHostId(props.hostId),
                providerInstanceId: selection.providerInstanceId,
                modelId: selection.modelId,
              });
              setModelProblem(undefined);
            }}
            rememberChoice={false}
            selectedModelId={model?.modelId}
            selectedProviderInstanceId={model?.providerInstanceId}
            unselectedLabel="Choose model"
          />
        )}
        {modelProblem === undefined ? null : <OctantFieldError>{modelProblem}</OctantFieldError>}
      </OctantField>
      <div className="review-flow__new-role-actions settings-view__actions">
        <OctantButton
          disabled={props.busy || adding || noModels}
          onClick={() => void add()}
          size="sm"
          variant="secondary"
        >
          Add role
        </OctantButton>
        <OctantButton onClick={props.onCancel} size="sm" variant="ghost">
          Cancel
        </OctantButton>
      </div>
    </div>
  );
}

function usedInLine(usedIn: RoleUse): string | undefined {
  const places = [...usedIn.flows, ...(usedIn.otherChecks ? ["Outside the flows"] : [])];
  return places.length === 0 ? undefined : `A change here also applies in ${places.join(", ")}.`;
}

/**
 * A stage opened under its strip: its name, what does it and its note, then,
 * for a role, the role's models as Model roles lists them. The models are the
 * role's own record, so a change here is a change to the role everywhere.
 */
export function ReviewFlowStageEditor(props: ReviewFlowStageEditorProps) {
  const { stage } = props;
  const selectId = useId();
  const [creating, setCreating] = useState(false);
  const readOnly = !props.canChange;
  const outside = props.when !== undefined;
  const name = stageName(stage);
  const roleId = stage.kind === "lead-check" ? undefined : String(stage.modelRole);
  const roleName =
    roleId === undefined ? undefined : modelRoleNamesFor(props.configuration)(roleId);
  const roles = stage.kind === "build" ? BUILD_ROLE_OPTIONS : checkRoleOptions(props.configuration);
  const options = [
    ...roles.map((role) => ({ id: String(role.id), label: role.label })),
    ...(stage.kind === "build" || outside ? [] : [{ id: LEAD_CHOICE, label: "The lead thread" }]),
    ...(stage.kind === "build" || readOnly ? [] : [{ id: NEW_ROLE_CHOICE, label: "New role…" }]),
  ];
  const problemAt = (field: NonNullable<StageProblem["field"]>) =>
    props.problem !== undefined && props.problem.field === field
      ? props.problem.message
      : undefined;
  const roleProblem = problemAt("modelRole");
  const usedIn = usedInLine(props.usedIn);

  return (
    <div aria-label={`${name} stage`} className="review-flow__stage" id={props.id} role="group">
      <div className="review-flow__fields">
        {stage.kind === "build" ? null : (
          <TextField
            autoFocus={props.focusName}
            label="Name"
            maxLength={MAX_REVIEW_FLOW_NAME_LENGTH}
            onCommit={props.onName}
            problem={problemAt("name")}
            readOnly={readOnly}
            saving={props.saving}
            value={stage.name}
            version={props.version}
          />
        )}
        <OctantField>
          <OctantFieldLabel htmlFor={selectId}>Done by</OctantFieldLabel>
          <OctantSelectField
            {...(roleProblem === undefined ? {} : { "aria-describedby": `${selectId}-problem` })}
            aria-label={`${name}, done by`}
            className="settings-view__select"
            disabled={readOnly}
            id={selectId}
            onValueChange={(value) => {
              if (value === NEW_ROLE_CHOICE) {
                setCreating(true);
                return;
              }
              setCreating(false);
              if (value === LEAD_CHOICE) {
                props.onDoneBy({ kind: "lead" });
                return;
              }
              const role = roles.find((entry) => String(entry.id) === value);
              if (role !== undefined) props.onDoneBy({ kind: "role", modelRole: role.id });
            }}
            options={options}
            placeholder={ROLE_GONE_LABEL}
            value={roleId ?? LEAD_CHOICE}
          />
          {roleProblem === undefined ? null : (
            <OctantFieldError id={`${selectId}-problem`}>{roleProblem}</OctantFieldError>
          )}
        </OctantField>
        {props.when === undefined ? null : (
          <TextField
            className="review-flow__field--wide"
            label="When"
            maxLength={MAX_REVIEW_FLOW_WHEN_LENGTH}
            onCommit={props.onWhen}
            problem={problemAt("when")}
            readOnly={readOnly}
            saving={props.saving}
            value={props.when}
            version={props.version}
            warnsOfSecret
          />
        )}
        {stage.kind === "build" || outside ? null : (
          <TextField
            className="review-flow__field--wide"
            label="Note"
            maxLength={MAX_REVIEW_FLOW_NOTE_LENGTH}
            onCommit={props.onNote}
            problem={problemAt("note")}
            readOnly={readOnly}
            saving={props.saving}
            value={stage.note ?? ""}
            version={props.version}
            warnsOfSecret
          />
        )}
      </div>
      {props.problem === undefined || props.problem.field !== undefined ? null : (
        <OctantFieldError>{props.problem.message}</OctantFieldError>
      )}
      {creating ? (
        <NewRoleForm
          busy={props.rolesBusy}
          configuration={props.configuration}
          groups={props.groups}
          hostId={props.hostId}
          onAdd={async (role) => {
            const problem = await props.onNewRole(role);
            if (problem === undefined) setCreating(false);
            return problem;
          }}
          onCancel={() => setCreating(false)}
        />
      ) : roleId === undefined || roleName === undefined ? null : (
        <div aria-label={`${roleName} models`} className="review-flow__role" role="group">
          <p className="review-flow__role-line">
            <strong>{roleName}</strong> is one role.{usedIn === undefined ? null : ` ${usedIn}`}
          </p>
          {props.roleMessage === undefined ? null : (
            <p className="review-flow__role-message" role="status">
              {props.roleMessage}
            </p>
          )}
          <div className="model-role">
            <ModelRoleModels
              choices={false}
              disabled={props.rolesBusy}
              groups={props.groups}
              headingId={`${props.id}-role`}
              hostId={props.hostId}
              onChange={(next) => props.onRoleModels(roleId, next)}
              readOnly={readOnly}
              {...(props.readiness === undefined ? {} : { readiness: props.readiness })}
              {...(props.onVerifyTools === undefined ? {} : { onVerifyTools: props.onVerifyTools })}
              role={rolePresentationIn(props.configuration, roleId)}
              slot={props.configuration.slots.find((slot) => String(slot.id) === roleId)}
            />
          </div>
        </div>
      )}
      <div className="review-flow__stage-actions settings-view__actions">
        {readOnly ? null : props.actions}
        <OctantButton
          aria-label={`Close ${name}`}
          className="review-flow__close"
          onClick={props.onClose}
          size="sm"
          variant="ghost"
        >
          Close
        </OctantButton>
      </div>
    </div>
  );
}
