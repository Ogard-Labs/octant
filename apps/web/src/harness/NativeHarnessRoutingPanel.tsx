import { OctantEmpty } from "../ui/base/OctantEmpty";
import { ArrowDown, ArrowUp, X } from "../ui/icons";
import { useCallback, useContext, useRef, useState } from "react";
import {
  DEFAULT_HELPERS_OF_STARTED_THREADS,
  DEFAULT_NATIVE_HARNESS_JOB_SLOTS,
  decodeHostId,
  type HelpersOfStartedThreads,
  NATIVE_HARNESS_BUILT_IN_SLOT_IDS,
  NativeHarnessJob,
  type NativeHarnessRoutingConfiguration,
  type NativeHarnessSlot,
  type ProviderInstanceId,
  type ProviderModelId,
  type ProviderReadiness,
} from "@octant/contracts";
import {
  MODEL_ROLE_NEEDS,
  suggestModelRoles,
  type PickerGroup,
  type PickerModel,
  type RoleSuggestion,
} from "@octant/domain";
import { roomOf } from "../usage/providerRoom";
import { useProviderRooms } from "../usage/useProviderRooms";
import type { ModelToolVerification } from "../providers/useProviderController";
import {
  SettingRow,
  SettingsFold,
  SettingsSection,
  useRevealedFocus,
} from "../settings/primitives";
import { settingId } from "../settings/registry";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSplitButton } from "../ui/base/OctantSplitButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { readableModelId } from "../providers/providerModelLabel";
import { ModelRoleEditor } from "./ModelRoleEditor";
import { ModelRoleRemovalConfirm } from "./ModelRoleRemovalConfirm";
import { nativeHarnessReadinessById, roleSuggestionModels } from "./modelRoleOptions";
import { RoleSuggestionPreview } from "./RoleSuggestionPreview";
import { BenchmarkAdviceContext } from "../usage/benchmarks/BenchmarkAdviceContext";
import { BenchmarkRoleSuggestion } from "./BenchmarkRoleSuggestion";
import {
  ADVISOR_ROLE,
  UNRESOLVED_BUILT_IN_SLOT_IDS,
  activeBoundSlotIds,
  isOwnModelRole,
  rolePresentationIn,
  slotFromSuggestion,
  slotWithCandidates,
  visibleModelRoles,
} from "./modelRoles";
import {
  modelRoleRoutingOutcomeMessage,
  useModelRoleRouting,
  type ModelRoleRouting,
  type ModelRoleRoutingClient,
} from "./useModelRoleRouting";
import "./native-harness.css";

/** A configured direct endpoint, whether or not it has listed models yet. */
export interface NativeHarnessProviderOption {
  readonly instanceId: string;
  readonly label: string;
  readonly modelCount: number;
  /** What the endpoint last reported; absent when it was never probed. */
  readonly readiness?: ProviderReadiness;
}

interface RoutingPanelProps {
  readonly hostId: string;
  /** Configured direct-endpoint providers. Without any, the section explains why it is empty. */
  readonly providers: ReadonlyArray<NativeHarnessProviderOption>;
  /** The harness endpoints' models as the compact model chooser lists them. */
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly onOpenModelEndpoints?: () => void;
  /** One explicit request that proves whether a model calls tools; absent hides the action. */
  readonly onVerifyTools?: (
    providerInstanceId: ProviderInstanceId,
    modelId: ProviderModelId,
  ) => Promise<ModelToolVerification>;
  /** A search result or link named this part: land on the Builder, or on the Advisor. */
  readonly focused?: boolean;
  /** A search result or link named Agents in threads you start: land on its row. */
  readonly focusedHelpers?: boolean;
  /** A search result or link named Choose agent models per thread: land on its row. */
  readonly focusedAgentModels?: boolean;
  /**
   * Which roles this panel draws, over the one routing record. The roles every
   * provider's threads use are on Orchestration. The Advisor is the built-in
   * harness's own, so it sits with the model endpoints on Providers & Models.
   */
  readonly part?: "roles" | "advisor";
  /**
   * The review flows that name a role, by the role's id. Removing a role of
   * the person's own asks first and names them, because their stages are left
   * with no role.
   */
  readonly flowsUsingRole?: (roleId: string) => ReadonlyArray<string>;
}

/**
 * The panel reads the roles' record itself from `client`, or draws the one
 * `routing` its page already holds, where another section edits the same
 * record beside it.
 */
export type NativeHarnessRoutingPanelProps = RoutingPanelProps &
  (
    | { readonly client: ModelRoleRoutingClient; readonly routing?: undefined }
    | { readonly routing: ModelRoleRouting; readonly client?: undefined }
  );

/**
 * Editable jobs the server actually resolves through the routing table.
 *
 * - `lead` runs on the model picked in the thread's composer, and the Builder
 *   only takes over when that model stops answering.
 * - `advisor` runs only on the Advisor role, so the Advisor row's Off and
 *   removal are the whole truth.
 * - `planner`, `explorer`, `title`, and `compaction` stay in the
 *   wire schema so saved routing still decodes, but are hidden here while no
 *   server caller resolves them.
 */
const EDITABLE_JOBS = [
  "researcher",
  "implementer",
  "reviewer",
  "image-understanding",
  "summary",
  "custom",
] as const satisfies ReadonlyArray<NativeHarnessJob>;
type EditableJob = (typeof EDITABLE_JOBS)[number];

const JOB_LABELS: Readonly<Record<EditableJob, string>> = {
  researcher: "Research",
  implementer: "Implementing",
  reviewer: "Reviewing finished work",
  "image-understanding": "Reading images",
  summary: "Repository lessons",
  custom: "Custom agents",
};

const HELPERS_LABEL = "Agents in threads you start";
const HELPERS_OPTIONS: ReadonlyArray<{
  readonly id: HelpersOfStartedThreads;
  readonly label: string;
}> = [
  { id: "thread-model", label: "Use the thread's model" },
  { id: "model-roles", label: "Use model roles" },
];
const AGENT_MODELS_LABEL = "Choose agent models per thread";
const HELPERS_DEFAULT_LABEL =
  HELPERS_OPTIONS.find((option) => option.id === DEFAULT_HELPERS_OF_STARTED_THREADS)?.label ?? "";

/** The roles, by their Settings names, that list a model from this endpoint. */

/**
 * Only the roles the suggestion policy knows are suggested: an Advisor or a
 * custom role opened an empty preview whose Use these could never be pressed.
 */
const SUGGESTABLE_ROLE_IDS: ReadonlySet<string> = new Set(
  MODEL_ROLE_NEEDS.map((need) => need.roleId),
);
export function nativeHarnessSlotsUsing(
  configuration: NativeHarnessRoutingConfiguration,
  providerInstanceId: string,
): ReadonlyArray<string> {
  return configuration.slots
    .filter(
      (slot) =>
        slot.candidates.some(
          (candidate) => String(candidate.providerInstanceId) === providerInstanceId,
        ) || String(slot.overflowPromotion?.providerInstanceId) === providerInstanceId,
    )
    .map((slot) => rolePresentationIn(configuration, String(slot.id)).label);
}

/**
 * Settings → Orchestration → Model roles. A role (a slot, in the CLI and the
 * guide) is an ordered list of models: the main one, then fallbacks. Every
 * change is sent at once with the version it was read at, so two editors
 * cannot silently overwrite each other and nothing waits behind a Save step.
 */
export function NativeHarnessRoutingPanel(props: NativeHarnessRoutingPanelProps) {
  return props.routing === undefined ? (
    <OwnRoutingPanel {...props} client={props.client} />
  ) : (
    <RoutingPanel {...props} routing={props.routing} />
  );
}

function OwnRoutingPanel(props: RoutingPanelProps & { readonly client: ModelRoleRoutingClient }) {
  const routing = useModelRoleRouting(props.client);
  return <RoutingPanel {...props} routing={routing} />;
}

function RoutingPanel(props: RoutingPanelProps & { readonly routing: ModelRoleRouting }) {
  const benchmarks = useContext(BenchmarkAdviceContext)?.client;
  const [benchmarkRoles, setBenchmarkRoles] =
    useState<ReadonlyArray<{ readonly id: string; readonly label: string }>>();
  const { routing } = props;
  const { settings, pending, status } = routing;
  // What the last change made here came to, when it was not saved.
  const [outcome, setOutcome] = useState<string>();
  const message = status === "error" ? routing.error : outcome;
  const landing = useRef<HTMLTableRowElement>(null);
  const rooms = useProviderRooms();
  // The suggestion being previewed. Nothing is saved until the person accepts.
  const [preview, setPreview] = useState<ReadonlyArray<RoleSuggestion>>();
  // A role of the person's own that review flows name, held until they confirm removing it.
  const [removing, setRemoving] = useState<{
    readonly label: string;
    readonly flows: ReadonlyArray<string>;
    readonly configuration: NativeHarnessRoutingConfiguration;
  }>();
  useRevealedFocus(landing, props.focused === true && status === "ready");

  const send = routing.commit;
  const commit = useCallback(
    async (
      configuration: NativeHarnessRoutingConfiguration,
      helpersOfStartedThreads?: HelpersOfStartedThreads,
      helperModelsPerThread?: boolean,
    ) => {
      if (settings === undefined || pending !== undefined) return;
      setOutcome(undefined);
      const result = await send({
        configuration,
        ...(helpersOfStartedThreads === undefined ? {} : { helpersOfStartedThreads }),
        ...(helperModelsPerThread === undefined ? {} : { helperModelsPerThread }),
      });
      setOutcome(modelRoleRoutingOutcomeMessage(result));
    },
    [send, settings, pending],
  );

  const advisorOnly = props.part === "advisor";
  if (status === "loading") {
    return <p role="status">{advisorOnly ? "Loading the Advisor…" : "Loading model roles…"}</p>;
  }
  if (status === "error" || settings === undefined) {
    return (
      <OctantAlert className="native-harness-panel__error" tone="danger">
        {message ?? (advisorOnly ? "The Advisor is unavailable." : "Model roles are unavailable.")}
      </OctantAlert>
    );
  }

  const configuration = pending?.configuration ?? settings.configuration;
  const helpers =
    pending?.helpersOfStartedThreads ??
    settings.helpersOfStartedThreads ??
    DEFAULT_HELPERS_OF_STARTED_THREADS;
  const agentModelsPerThread =
    pending?.helperModelsPerThread ?? settings.helperModelsPerThread ?? false;
  const saving = pending !== undefined;
  const activeBound = activeBoundSlotIds(configuration);
  const visibleRoles = visibleModelRoles(configuration);
  const hiddenSlotIds = new Set<string>(
    [...UNRESOLVED_BUILT_IN_SLOT_IDS].filter((id) => !activeBound.has(id)),
  );
  const shownIds = new Set<string>([
    ...visibleRoles.map((role) => role.id),
    ADVISOR_ROLE.id,
    ...hiddenSlotIds,
  ]);
  // A role this page has no name for (a custom slot, saved from the CLI or
  // targeted by a live job) still shows under Other roles so it cannot hide a
  // model Octant would use. Built-in slots with no live job binding stay hidden.
  const otherRoleIds = [
    ...new Set([...configuration.slots.map((slot) => String(slot.id)), ...activeBound]),
  ].filter((id) => !shownIds.has(id));
  const otherRoles = otherRoleIds.map((id) => rolePresentationIn(configuration, id));
  const standardSlot = (job: NativeHarnessJob) =>
    String(DEFAULT_NATIVE_HARNESS_JOB_SLOTS.find((binding) => binding.job === job)?.slotId);
  const boundSlot = (job: NativeHarnessJob) => {
    const explicit = configuration.jobSlots.find((binding) => binding.job === job)?.slotId;
    return explicit === undefined ? standardSlot(job) : String(explicit);
  };
  const slotIds = [
    ...new Set([
      ...NATIVE_HARNESS_BUILT_IN_SLOT_IDS.filter((id) => !hiddenSlotIds.has(id)),
      ...configuration.slots.map((slot) => String(slot.id)).filter((id) => !hiddenSlotIds.has(id)),
      ...EDITABLE_JOBS.map(boundSlot),
    ]),
  ];
  const slotFor = (id: string) => configuration.slots.find((slot) => String(slot.id) === id);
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

  const modelsOf = (group: PickerGroup) => group.sections.flatMap((section) => section.models);
  const hasModels = props.groups.some((group) => modelsOf(group).length > 0);
  const waitingProviders = props.providers.filter((option) => option.modelCount === 0);
  // Octant never picks a model by itself. With exactly one endpoint ready and
  // no Builder, it offers one, and the person decides.
  const readyGroups = props.groups.filter(
    (group) => group.readiness === "ready" && modelsOf(group).length > 0,
  );
  const suggestedGroup =
    readyGroups.length === 1 && (slotFor("default")?.candidates.length ?? 0) === 0
      ? readyGroups[0]
      : undefined;
  const suggestedModel: PickerModel | undefined =
    suggestedGroup === undefined
      ? undefined
      : (modelsOf(suggestedGroup).find((picker) => picker.toolsVerifiable !== true) ??
        modelsOf(suggestedGroup)[0]);
  const suggestedCount = suggestedGroup === undefined ? 0 : modelsOf(suggestedGroup).length;

  const standardJobs = EDITABLE_JOBS.every((job) => boundSlot(job) === standardSlot(job));
  // A fresh host stores the standard bindings, so only a chosen model or a
  // changed binding counts as routing someone saved.
  const hasSavedRouting =
    configuration.slots.some(
      (slot) => !hiddenSlotIds.has(String(slot.id)) && slot.candidates.length > 0,
    ) || !standardJobs;

  const readiness = nativeHarnessReadinessById(props.providers);
  const suggest = (roleIds: ReadonlyArray<string>) => {
    // A single Reviewer is chosen against the Builder the person has saved.
    const builder = slotFor("default")?.candidates[0];
    const builderKind =
      builder === undefined
        ? undefined
        : props.groups.find(
            (group) => String(group.instance.id) === String(builder.providerInstanceId),
          )?.instance.driverKind;
    setPreview(
      suggestModelRoles({
        models: roleSuggestionModels(
          props.groups,
          (instanceId) => roomOf(rooms, instanceId).standing === "limited",
        ),
        roleIds,
        ...(roleIds.length === 1 && builderKind !== undefined
          ? { builderMain: { providerKind: builderKind } }
          : {}),
      }),
    );
  };
  const useSuggestions = () => {
    if (preview === undefined) return;
    let next = configuration;
    for (const suggestion of preview) {
      const saved = next.slots.find((slot) => String(slot.id) === suggestion.roleId);
      const slot = slotFromSuggestion(suggestion.roleId, saved, suggestion, props.hostId);
      if (slot === saved) continue;
      next = {
        ...next,
        slots: [
          ...next.slots.filter((entry) => String(entry.id) !== suggestion.roleId),
          ...(slot === undefined ? [] : [slot]),
        ],
      };
    }
    setPreview(undefined);
    void commit(next);
  };
  const editor = (role: {
    readonly id: string;
    readonly label: string;
    readonly meaning: string;
  }) => (
    <ModelRoleEditor
      disabled={saving}
      groups={props.groups}
      hostId={props.hostId}
      key={role.id}
      onChange={(next) => {
        const flows =
          next === undefined && isOwnModelRole(role.id)
            ? (props.flowsUsingRole?.(role.id) ?? [])
            : [];
        if (flows.length === 0) {
          void commit(withSlot(role.id, next));
          return;
        }
        setRemoving({ label: role.label, flows, configuration: withSlot(role.id, next) });
      }}
      readiness={readiness}
      {...(props.onVerifyTools === undefined ? {} : { onVerifyTools: props.onVerifyTools })}
      role={role}
      row={
        role.id === (advisorOnly ? ADVISOR_ROLE.id : "default")
          ? {
              ref: landing,
              settingId: settingId(advisorOnly ? "advisor" : "model-roles"),
              focused: props.focused === true,
            }
          : {}
      }
      slot={slotFor(role.id)}
    />
  );
  const rolesTable = (
    roles: ReadonlyArray<{ readonly id: string; readonly label: string; readonly meaning: string }>,
    label: string,
  ) => (
    <table aria-label={label} className="model-roles-table">
      <thead>
        <tr>
          <th scope="col">Role</th>
          <th scope="col">Model</th>
        </tr>
      </thead>
      <tbody>{roles.map(editor)}</tbody>
    </table>
  );
  const suggestable = visibleRoles.filter((role) => SUGGESTABLE_ROLE_IDS.has(role.id));
  // One Suggest all for the whole table: per-row Suggest and Suggest from my
  // benchmarks put two buttons on every role.
  const suggestAll = !hasModels ? null : benchmarks === undefined ? (
    <OctantButton
      disabled={saving}
      onClick={() => suggest(suggestable.map((role) => role.id))}
      size="sm"
      variant="ghost"
    >
      Suggest all
    </OctantButton>
  ) : (
    <OctantSplitButton
      groupLabel="Suggest models for every role"
      menu={{
        // The button ends on the content edge, so its menu opens leftward
        // from there instead of running 200px past it.
        align: "end",
        items: [{ label: "Suggest all from my benchmarks", value: "benchmarks" }],
        onValueChange: () => setBenchmarkRoles(suggestable),
        triggerLabel: "More ways to suggest",
        value: "",
      }}
      onClick={() => suggest(suggestable.map((role) => role.id))}
    >
      Suggest all
    </OctantSplitButton>
  );

  if (advisorOnly) {
    return (
      <section aria-label="Advisor" className="native-harness-panel">
        <SettingsSection
          description="For threads that run on a model endpoint. Threads on other providers have no Advisor."
          title="Advisor"
        >
          <div className="setgroup native-harness-roles">
            {message === undefined ? null : (
              <p className="native-harness-panel__message" role="status">
                {message}
              </p>
            )}
            {rolesTable([ADVISOR_ROLE], "Advisor")}
          </div>
        </SettingsSection>
      </section>
    );
  }

  return (
    <section aria-label="Model roles" className="native-harness-panel">
      <SettingsSection
        {...(suggestAll === null || (props.providers.length === 0 && !hasSavedRouting)
          ? {}
          : { actions: suggestAll })}
        description="Coordinators, their workers and the agents of both use these roles."
        title="Model roles"
      >
        {props.providers.length === 0 && !hasSavedRouting ? (
          <OctantEmpty
            layout="line"
            action={
              props.onOpenModelEndpoints === undefined ? null : (
                <OctantButton onClick={props.onOpenModelEndpoints} size="sm" variant="secondary">
                  Open Model endpoints
                </OctantButton>
              )
            }
            detail="Add a model endpoint, then choose which of its models does which job."
            title="No model endpoint yet"
            tone="page"
          />
        ) : (
          <div className="setgroup native-harness-roles">
            {/* The outcome of the last change sits above the roles, where it is
                seen whichever row was changed. */}
            {message === undefined ? null : (
              <p className="native-harness-panel__message" role="status">
                {message}
              </p>
            )}
            {hasModels ? null : (
              <div className="native-harness-roles__notice">
                <span className="oct-meta">
                  {waitingProviders.length === 0
                    ? "No model endpoint is ready."
                    : `No models from ${waitingProviders.map((option) => option.label).join(", ")} yet.`}
                </span>
                {props.onOpenModelEndpoints === undefined ? null : (
                  <OctantButton onClick={props.onOpenModelEndpoints} size="sm" variant="secondary">
                    {props.providers.length === 0 ? "Add a model endpoint" : "Open Model endpoints"}
                  </OctantButton>
                )}
              </div>
            )}
            {suggestedGroup === undefined || suggestedModel === undefined ? null : (
              <div
                aria-label="Choose a Builder to start"
                className="native-harness-suggestion"
                role="group"
              >
                <div className="native-harness-suggestion__copy">
                  <span className="setrow-label">Choose a Builder to start</span>
                  <p className="setrow-hint">
                    {suggestedGroup.instance.displayName} has {suggestedCount} model
                    {suggestedCount === 1 ? "" : "s"}. Every role uses the Builder until you give it
                    its own.
                  </p>
                </div>
                <OctantButton
                  disabled={saving}
                  onClick={() =>
                    void commit(
                      withSlot(
                        "default",
                        slotWithCandidates("default", slotFor("default"), [
                          {
                            hostId: props.hostId as never,
                            providerInstanceId: suggestedGroup.instance.id,
                            modelId: suggestedModel.model.id,
                          },
                        ]),
                      ),
                    )
                  }
                  variant="default"
                >
                  Use {readableModelId(suggestedModel.model.displayName)} as the Builder
                </OctantButton>
              </div>
            )}
            {rolesTable(visibleRoles, "Model roles")}
            {/* The rarer choices are the group's own fold rows, as on every
                Settings page; a 32px grey chevron line was a look of its own. */}
            {otherRoles.length === 0 ? null : (
              <SettingsFold
                className="native-harness-jobs"
                state={`${String(otherRoles.length)} ${otherRoles.length === 1 ? "role" : "roles"}`}
                title="Other roles"
              >
                {rolesTable(otherRoles, "Other roles")}
              </SettingsFold>
            )}
            <SettingRow
              atDefault={helpers === DEFAULT_HELPERS_OF_STARTED_THREADS}
              defaultValue={HELPERS_DEFAULT_LABEL}
              description="An agent runs on its thread's model unless you choose model roles, and a model tagged in a message always wins."
              focused={props.focusedHelpers === true}
              label={HELPERS_LABEL}
              scope="host"
              settingId="helpers-of-started-threads"
            >
              <OctantSelectField
                aria-label={HELPERS_LABEL}
                className="settings-view__select window-no-drag"
                disabled={saving}
                onValueChange={(value) => {
                  const next = HELPERS_OPTIONS.find((option) => option.id === value)?.id;
                  if (next === undefined || next === helpers) return;
                  void commit(configuration, next);
                }}
                options={HELPERS_OPTIONS}
                value={helpers}
              />
            </SettingRow>
            <SettingRow
              description="Adds an Agents row to the model picker of a thread you start, where you choose the model its agents run on."
              focused={props.focusedAgentModels === true}
              label={AGENT_MODELS_LABEL}
              scope="host"
              settingId="agent-models-per-thread"
            >
              <OctantSwitch
                checked={agentModelsPerThread}
                disabled={saving}
                label={AGENT_MODELS_LABEL}
                onCheckedChange={(checked) => void commit(configuration, undefined, checked)}
              />
            </SettingRow>
            <SettingsFold
              className="native-harness-jobs"
              state={standardJobs ? "Standard" : "Changed"}
              title="Which job uses which role"
            >
              {EDITABLE_JOBS.map((job) => (
                <div className="native-harness-job" key={job}>
                  <span>{JOB_LABELS[job]}</span>
                  <OctantSelectField
                    aria-label={`${JOB_LABELS[job]} role`}
                    className="settings-view__select"
                    disabled={saving}
                    onValueChange={(value) => {
                      if (value === boundSlot(job)) return;
                      void commit({
                        ...configuration,
                        jobSlots: [
                          ...configuration.jobSlots.filter((binding) => binding.job !== job),
                          { job, slotId: value as never },
                        ],
                      });
                    }}
                    options={slotIds.map((id) => ({
                      id,
                      label: rolePresentationIn(configuration, id).label,
                    }))}
                    value={boundSlot(job)}
                  />
                </div>
              ))}
            </SettingsFold>
          </div>
        )}
      </SettingsSection>
      {benchmarks === undefined || benchmarkRoles === undefined ? null : (
        <BenchmarkRoleSuggestion
          client={benchmarks}
          roles={benchmarkRoles}
          groups={props.groups}
          disabled={saving}
          onCancel={() => setBenchmarkRoles(undefined)}
          onAccept={(picks) => {
            setBenchmarkRoles(undefined);
            if (picks.length === 0) return;
            const hostId = decodeHostId(props.hostId);
            let next = configuration;
            for (const pick of picks) {
              const saved = next.slots.find((slot) => String(slot.id) === pick.roleId);
              const slot = slotWithCandidates(
                pick.roleId,
                saved,
                pick.models.map((model) => ({
                  hostId,
                  providerInstanceId: model.providerInstanceId,
                  modelId: model.modelId,
                  ...(model.effort === undefined ? {} : { reasoning: model.effort }),
                })),
              );
              next = {
                ...next,
                slots: [
                  ...next.slots.filter((entry) => String(entry.id) !== pick.roleId),
                  ...(slot === undefined ? [] : [slot]),
                ],
              };
            }
            void commit(next);
          }}
        />
      )}
      {preview === undefined ? null : (
        <RoleSuggestionPreview
          onCancel={() => setPreview(undefined)}
          onUse={useSuggestions}
          suggestions={preview.map((suggestion) => ({
            label: rolePresentationIn(configuration, suggestion.roleId).label,
            suggestion,
          }))}
        />
      )}
      {removing === undefined ? null : (
        <ModelRoleRemovalConfirm
          flows={removing.flows}
          label={removing.label}
          onCancel={() => setRemoving(undefined)}
          onConfirm={() => {
            setRemoving(undefined);
            void commit(removing.configuration);
          }}
        />
      )}
    </section>
  );
}
