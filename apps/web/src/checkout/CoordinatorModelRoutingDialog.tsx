import {
  NativeHarnessClientFailure,
  type NativeHarnessClient,
} from "@octant/client-runtime/native-harness-client";
import {
  createReviewFlowsClient,
  type ReviewFlowsClient,
} from "@octant/client-runtime/review-flows-client";
import {
  decodeNativeHarnessSlotId,
  MAX_NATIVE_HARNESS_SLOT_CANDIDATES,
  type CoordinatorChoices,
  type NativeHarnessProjectRoutingOverride,
  type NativeHarnessRoutingSettings,
  type NativeHarnessSlot,
  type NativeHarnessSlotCandidate,
  type ProviderReadiness,
} from "@octant/contracts";
import type { ReviewFlowsDocument } from "@octant/contracts/review-flows";
import {
  checkCoordinatorChoices,
  coordinatorChoicesWithRole,
  coordinatorModelNotInSettingsMessage,
  coordinatorModelRoleChoiceOf,
  coordinatorRoutingRoleIds,
  findPickerModel,
  modelRoleListInForceWithSource,
  storedCoordinatorChoices,
  type CoordinatorChoicesUnavailable,
  type PickerGroup,
} from "@octant/domain";
import { modelRoleNamesFor } from "@octant/domain/model-role-names";
import { defaultReviewFlow, findReviewFlow } from "@octant/domain/review-flows-policy";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import { ModelRoleEditor } from "../harness/ModelRoleEditor";
import { rolePresentationIn } from "../harness/modelRoles";
import { notifyAgentsModelSettingsChanged } from "../providers/agentsModelSettings";
import { SettingsSkeletonRows } from "../settings/primitives";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantSelectField } from "../ui/base/OctantSelect";
import "../ui/base/octant-form-dialog.css";
import "./coordinator-model-routing.css";

const USE_PROJECT = "project";
const CHOOSE = "coordinator";
const FLOWS_OFF = "off";
/** The select's value for Settings' own default flow; a flow's name is never empty. */
const SETTINGS_DEFAULT = "";
/** The Builder role's id, whose list every empty role uses. */
const BUILDER = "default";
const REVIEW_FLOWS_MEANING =
  "The checks a finished change goes through, one after the other, before it is done.";
const DEFAULT_FLOW_MEANING = "Suggested for work that names no other flow.";
const STALE_MESSAGE = "Changed elsewhere. Reloaded; make your change again.";
/** A coordinator that never chose: every part follows the Project. */
const NO_CHOICES: CoordinatorChoices = {};

/** What the host did with a change to the choices: kept it, or refused it in its own words. */
export type CoordinatorModelRoutingSaveOutcome =
  | { readonly status: "ok" }
  | { readonly status: "refused"; readonly message: string };

export interface CoordinatorModelRoutingDialogProps {
  /** The coordinator's title, or the Project's name for its conversation. */
  readonly title: string;
  readonly projectId: string;
  /** The choices the thread's record keeps. Absent, every part follows the Project. */
  readonly choices: CoordinatorChoices | undefined;
  /**
   * Why this thread keeps no choices of its own. Set, the dialog only shows
   * each list in force and where it comes from.
   */
  readonly keepsNone?: Exclude<CoordinatorChoicesUnavailable, "not-a-coordinator">;
  readonly client: Pick<NativeHarnessClient, "routing" | "updateRouting" | "projectRoutingState">;
  readonly serverUrl: string;
  readonly windowCapability: string;
  /** Stands in for this host's review flows client. */
  readonly reviewFlowsClient?: Pick<ReviewFlowsClient, "read">;
  /** The Project's own Review flows choice is Off. */
  readonly projectReviewFlowsOff: boolean;
  readonly hostId: string;
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly readiness?: ReadonlyMap<string, ProviderReadiness>;
  readonly onSave: (choices: CoordinatorChoices) => Promise<CoordinatorModelRoutingSaveOutcome>;
  readonly onEditInSettings: () => void;
  readonly onClose: () => void;
  readonly restoreFocus?: RefObject<HTMLElement | null>;
}

interface Loaded {
  readonly host: NativeHarnessRoutingSettings;
  readonly project: NativeHarnessProjectRoutingOverride | null;
  /** Absent where this host's flows could not be read. */
  readonly flows: ReviewFlowsDocument | undefined;
}

/** A model the coordinator may not keep until Settings lists it, and the change that waits on it. */
interface Refusal {
  readonly roleId: string;
  readonly candidate: NativeHarnessSlotCandidate;
  readonly pending: CoordinatorChoices;
}

const KEEPS_NONE_SENTENCE: Readonly<
  Record<NonNullable<CoordinatorModelRoutingDialogProps["keepsNone"]>, string>
> = {
  "project-conversation":
    "The Project conversation uses the Project's models and review flows. They are changed in Settings.",
  "designated-planner":
    "The thread that surveys the board uses the Project's models and review flows. They are changed in Settings.",
};

/**
 * A coordinator's own choices: per model role the Project's list or a list of
 * its own, whether it uses review flows, and its default flow. The roles are
 * the ones its agent is shown each turn, with each model's state. Every change
 * is saved as it is made, under the thread's version; the host decides, and a
 * refusal shows its reason. On the Project conversation and a designated
 * planner the dialog only shows what is in force.
 */
export default function CoordinatorModelRoutingDialog(props: CoordinatorModelRoutingDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const rolesHeadingId = useId();
  const flowsHeadingId = useId();
  // The roles load after the dialog opens, so focus starts on the answer that
  // is there from the first frame.
  const done = useRef<HTMLButtonElement>(null);
  const { client, projectId, serverUrl, windowCapability } = props;
  const flowsClient = useMemo(
    () =>
      props.reviewFlowsClient ??
      createReviewFlowsClient({ baseUrl: serverUrl, fetch: globalThis.fetch, windowCapability }),
    [props.reviewFlowsClient, serverUrl, windowCapability],
  );
  const [loaded, setLoaded] = useState<Loaded>();
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [refusal, setRefusal] = useState<Refusal>();
  // Roles switched to "Choose for this coordinator" that hold no model yet. A
  // role is kept only with a model, so they live here until one is picked.
  const [choosing, setChoosing] = useState<ReadonlySet<string>>(new Set());
  // The choices as last saved from here. The record replaces them whenever it
  // changes, so another window's change shows.
  const [choices, setChoices] = useState<CoordinatorChoices>(props.choices ?? NO_CHOICES);
  // What was last read and saved, for a change that follows another before
  // this component has drawn the first: one made once Settings gained a model
  // is checked against the Settings just saved.
  const latest = useRef<{ loaded: Loaded | undefined; choices: CoordinatorChoices }>({
    loaded: undefined,
    choices,
  });
  useEffect(() => {
    const recorded = props.choices ?? NO_CHOICES;
    latest.current = { ...latest.current, choices: recorded };
    setChoices(recorded);
  }, [props.choices]);

  const load = useCallback(async () => {
    try {
      const [host, project, flows] = await Promise.all([
        client.routing(),
        client.projectRoutingState(projectId),
        // The roles still show where the flows cannot be read.
        flowsClient.read().then(
          (view) => view.document,
          () => undefined,
        ),
      ]);
      const next = { host, project: project.override, flows };
      latest.current = { ...latest.current, loaded: next };
      setLoaded(next);
      setStatus("ready");
    } catch (error) {
      setMessage(
        error instanceof NativeHarnessClientFailure
          ? error.message
          : "Model roles are unavailable.",
      );
      setStatus("error");
    }
  }, [client, flowsClient, projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const readOnly = props.keepsNone !== undefined;

  const nameOf = (candidate: NativeHarnessSlotCandidate) =>
    findPickerModel(props.groups, {
      providerInstanceId: candidate.providerInstanceId,
      modelId: candidate.modelId,
    })?.model.displayName ?? String(candidate.modelId);

  const save = async (next: CoordinatorChoices): Promise<boolean> => {
    const settings = latest.current.loaded?.host.configuration;
    if (settings === undefined) return false;
    // The host refuses a model Settings does not list for the role. Checked
    // here first, with the same rule, so the reason stands under that role.
    const outside = checkCoordinatorChoices({ choices: next, settings });
    if (outside !== undefined) {
      setRefusal({ roleId: String(outside.roleId), candidate: outside.candidate, pending: next });
      return false;
    }
    setRefusal(undefined);
    setSaving(true);
    setMessage(undefined);
    try {
      const outcome = await props.onSave(next);
      if (outcome.status === "ok") {
        const stored = storedCoordinatorChoices(next) ?? NO_CHOICES;
        latest.current = { ...latest.current, choices: stored };
        setChoices(stored);
        return true;
      }
      setMessage(outcome.message);
      // Settings or the Project may have changed under the dialog.
      await load();
      return false;
    } finally {
      setSaving(false);
    }
  };

  const addInSettings = async (
    id: string,
    candidate: NativeHarnessSlotCandidate,
  ): Promise<boolean> => {
    const host = latest.current.loaded?.host;
    if (host === undefined) return false;
    const saved = host.configuration.slots.find((slot) => String(slot.id) === id);
    if ((saved?.candidates.length ?? 0) >= MAX_NATIVE_HARNESS_SLOT_CANDIDATES) {
      setMessage("Settings already lists as many models as a role can hold.");
      return false;
    }
    const slot: NativeHarnessSlot = saved
      ? { ...saved, candidates: [...saved.candidates, candidate] }
      : { id: decodeNativeHarnessSlotId(id), candidates: [candidate] };
    setSaving(true);
    setMessage(undefined);
    try {
      const result = await client.updateRouting({
        configuration: {
          ...host.configuration,
          slots: [...host.configuration.slots.filter((entry) => String(entry.id) !== id), slot],
        },
        expectedVersion: host.version,
      });
      if (result.kind === "routing-settings") {
        const current = latest.current.loaded;
        if (current !== undefined) {
          const next = { ...current, host: result.settings };
          latest.current = { ...latest.current, loaded: next };
          setLoaded(next);
        }
        notifyAgentsModelSettingsChanged();
        return true;
      }
      if (result.kind === "routing-refused" && result.reason === "stale-version") {
        setMessage(STALE_MESSAGE);
        await load();
      } else if (result.kind === "routing-refused") setMessage(result.message);
      return false;
    } catch (error) {
      setMessage(
        error instanceof NativeHarnessClientFailure
          ? error.message
          : "Saving model roles in Settings failed.",
      );
      return false;
    } finally {
      setSaving(false);
    }
  };

  const notChoosing = (id: string) => new Set([...choosing].filter((entry) => entry !== id));

  const roles = () => {
    if (loaded === undefined) return null;
    const lists = {
      host: loaded.host.configuration,
      ...(loaded.project === null ? {} : { project: loaded.project.configuration }),
    };
    const roleIds = coordinatorRoutingRoleIds(
      loaded.flows,
      modelRoleNamesFor(loaded.host.configuration),
    );
    return roleIds.map((id) => {
      const role = rolePresentationIn(loaded.host.configuration, id);
      const own = choices.modelRoles?.find((entry) => String(entry.id) === id);
      const inForce = modelRoleListInForceWithSource(id, lists);
      const chosen = !readOnly && (own !== undefined || choosing.has(id));
      const waiting = refusal?.roleId === id ? refusal : undefined;
      return (
        <div className="coordinator-model-routing__role" key={id}>
          <ModelRoleEditor
            disabled={saving}
            groups={props.groups}
            hostId={props.hostId}
            {...(props.readiness === undefined ? {} : { readiness: props.readiness })}
            {...(chosen
              ? {}
              : { source: inForce?.source === "project" ? "From the Project" : "From Settings" })}
            headAction={
              readOnly ? null : (
                <OctantSelectField
                  aria-label={`${role.label} for this coordinator`}
                  className="coordinator-model-routing__choice"
                  disabled={saving}
                  onValueChange={(value) => {
                    if (value === CHOOSE && !chosen) {
                      // It starts from the list in force, the Project's or Settings'.
                      if (inForce === undefined) setChoosing(new Set([...choosing, id]));
                      else {
                        void save(
                          coordinatorChoicesWithRole(
                            latest.current.choices,
                            id,
                            coordinatorModelRoleChoiceOf(inForce.slot),
                          ),
                        );
                      }
                    } else if (value === USE_PROJECT && chosen) {
                      setChoosing(notChoosing(id));
                      setRefusal(undefined);
                      if (own !== undefined) {
                        void save(
                          coordinatorChoicesWithRole(latest.current.choices, id, undefined),
                        );
                      }
                    }
                  }}
                  options={[
                    { id: USE_PROJECT, label: "Use the Project's" },
                    { id: CHOOSE, label: "Choose for this coordinator" },
                  ]}
                  popupAlign="end"
                  value={chosen ? CHOOSE : USE_PROJECT}
                />
              )
            }
            onChange={(next) => {
              void save(
                coordinatorChoicesWithRole(
                  latest.current.choices,
                  id,
                  next === undefined ? undefined : coordinatorModelRoleChoiceOf(next),
                ),
              ).then((saved) => {
                if (saved) setChoosing(notChoosing(id));
              });
            }}
            readOnly={!chosen}
            role={role}
            slot={chosen ? own : inForce?.slot}
            {...(chosen
              ? {
                  onAddInSettings: (candidate: NativeHarnessSlotCandidate) =>
                    addInSettings(id, candidate),
                  settingsModels:
                    loaded.host.configuration.slots.find((slot) => String(slot.id) === id)
                      ?.candidates ?? [],
                  settingsModelsOwner: "A coordinator",
                }
              : {})}
          />
          {waiting === undefined ? null : (
            <div
              aria-label={`Add ${nameOf(waiting.candidate)} in Settings`}
              className="model-role__notice"
              role="group"
            >
              <span className="oct-meta">
                {coordinatorModelNotInSettingsMessage(nameOf(waiting.candidate), role.label)}
              </span>
              <OctantButton
                disabled={saving}
                onClick={() => {
                  void addInSettings(id, waiting.candidate).then((added) => {
                    // The change that was held is made now that Settings lists the model.
                    if (added) void save(waiting.pending);
                  });
                }}
                size="sm"
                variant="secondary"
              >
                Add in Settings too
              </OctantButton>
              <OctantButton onClick={() => setRefusal(undefined)} size="sm" variant="ghost">
                Cancel
              </OctantButton>
            </div>
          )}
        </div>
      );
    });
  };

  // With no Builder every worker runs on the coordinator's own model, which the
  // empty rows alone never said.
  const noBuilder = () => {
    if (loaded === undefined) return null;
    const builder = modelRoleListInForceWithSource(BUILDER, {
      host: loaded.host.configuration,
      ...(loaded.project === null ? {} : { project: loaded.project.configuration }),
    });
    const own = readOnly
      ? undefined
      : choices.modelRoles?.find((entry) => String(entry.id) === BUILDER);
    if ((own ?? builder?.slot)?.candidates.length) return null;
    return (
      <p className="coordinator-model-routing__note">
        No Builder model is chosen, so workers run on the same model as this conversation. To give
        each kind of work its own model, choose them in Settings.
      </p>
    );
  };

  const flows = () => {
    if (loaded === undefined) return null;
    if (loaded.flows === undefined) {
      return <p className="oct-meta">Review flows could not be read from this computer.</p>;
    }
    const document = loaded.flows;
    const settingsDefault = defaultReviewFlow(document);
    if (readOnly) {
      // A thread that keeps no choices has none to hold: each row says what is
      // in force, in words.
      const noFlows = document.flows.length === 0;
      const rows = [
        {
          name: "Review flows",
          meaning: REVIEW_FLOWS_MEANING,
          // On with no flow to use reads as if something were reviewed.
          ...(noFlows && !props.projectReviewFlowsOff
            ? { value: "None made yet", source: "They are made in Settings" }
            : { value: props.projectReviewFlowsOff ? "Off" : "On", source: "From the Project" }),
        },
        {
          name: "Default flow",
          meaning: DEFAULT_FLOW_MEANING,
          value: settingsDefault?.name ?? "None",
          source: noFlows ? undefined : "From Settings",
        },
      ];
      return rows.map((row) => (
        <div
          aria-label={row.name}
          className="coordinator-model-routing__row coordinator-model-routing__row--said"
          key={row.name}
          role="group"
        >
          <span>
            {row.name}
            <span className="oct-row-detail">{row.meaning}</span>
          </span>
          <span>
            {row.value}
            {row.source === undefined ? null : (
              <span className="model-role__source">{row.source}</span>
            )}
          </span>
        </div>
      ));
    }
    const stored = choices.defaultFlow === undefined ? undefined : String(choices.defaultFlow);
    const named = stored === undefined ? undefined : findReviewFlow(document, stored);
    const gone = stored !== undefined && named === undefined;
    const off = choices.reviewFlows === "off";
    const settingsDefaultLabel =
      settingsDefault === undefined
        ? "Settings' default"
        : `Settings' default (${settingsDefault.name})`;
    const reviewFlowsDetailId = `${flowsHeadingId}-review-flows`;
    const defaultFlowDetailId = `${flowsHeadingId}-default-flow`;
    const reviewFlowsDetail =
      !off && props.projectReviewFlowsOff
        ? "This Project has review flows off."
        : REVIEW_FLOWS_MEANING;
    const defaultFlowDetail =
      document.flows.length === 0
        ? "No review flows are made yet. They are made in Settings."
        : gone
          ? `No flow is named “${stored}” any more, so ${settingsDefaultLabel} is used.`
          : DEFAULT_FLOW_MEANING;
    return (
      <>
        <div className="coordinator-model-routing__row">
          <span>
            Review flows
            <span className="oct-row-detail" id={reviewFlowsDetailId}>
              {reviewFlowsDetail}
            </span>
          </span>
          <OctantSelectField
            aria-describedby={reviewFlowsDetailId}
            aria-label="Review flows for this coordinator"
            className="coordinator-model-routing__choice"
            disabled={saving}
            onValueChange={(value) => {
              if ((value === FLOWS_OFF) === off) return;
              const { reviewFlows: _previous, ...rest } = latest.current.choices;
              void save(value === FLOWS_OFF ? { ...rest, reviewFlows: "off" } : rest);
            }}
            options={[
              { id: USE_PROJECT, label: "Use the Project's" },
              { id: FLOWS_OFF, label: "Off" },
            ]}
            popupAlign="end"
            value={off ? FLOWS_OFF : USE_PROJECT}
          />
        </div>
        <div className="coordinator-model-routing__row">
          <span>
            Default flow
            <span className="oct-row-detail" id={defaultFlowDetailId}>
              {defaultFlowDetail}
            </span>
          </span>
          <OctantSelectField
            aria-describedby={defaultFlowDetailId}
            aria-label="Default flow for this coordinator"
            className="coordinator-model-routing__choice"
            disabled={saving || document.flows.length === 0}
            onValueChange={(value) => {
              if (value === (named?.name ?? stored ?? SETTINGS_DEFAULT)) return;
              const { defaultFlow: _previous, ...rest } = latest.current.choices;
              // Settings' default is no flow of the list, so it is kept as no name at all.
              const picked = document.flows.find((flow) => String(flow.name) === value);
              void save(picked === undefined ? rest : { ...rest, defaultFlow: picked.name });
            }}
            options={[
              { id: SETTINGS_DEFAULT, label: settingsDefaultLabel },
              ...document.flows.map((flow) => ({ id: String(flow.name), label: flow.name })),
              // A flow that is gone stays the stored choice until the person picks another.
              ...(gone && stored !== undefined ? [{ id: stored, label: stored }] : []),
            ]}
            popupAlign="end"
            value={named?.name ?? stored ?? SETTINGS_DEFAULT}
          />
        </div>
      </>
    );
  };

  return (
    <OctantDialog
      className="octant-form-dialog coordinator-model-routing"
      describedBy={descriptionId}
      initialFocus={done}
      label="Model routing"
      labelledBy={titleId}
      onClose={props.onClose}
      open
      {...(props.restoreFocus === undefined ? {} : { restoreFocus: props.restoreFocus })}
    >
      <OctantDialogHeader
        description={
          props.keepsNone === undefined
            ? `The models and review flows ${props.title} and its workers use.`
            : KEEPS_NONE_SENTENCE[props.keepsNone]
        }
        descriptionId={descriptionId}
        title="Model routing"
        titleId={titleId}
      />
      <div className="octant-form-dialog__body coordinator-model-routing__body">
        {message === undefined || status === "error" ? null : (
          <p className="oct-meta coordinator-model-routing__message" role="status">
            {message}
          </p>
        )}
        {status === "loading" ? (
          <SettingsSkeletonRows label="Loading model roles…" rows={5} />
        ) : null}
        {status === "error" ? (
          <OctantAlert tone="danger">{message ?? "Model roles are unavailable."}</OctantAlert>
        ) : null}
        {status !== "ready" ? null : (
          <>
            <section
              aria-labelledby={rolesHeadingId}
              className="coordinator-model-routing__section"
            >
              <h3 className="coordinator-model-routing__heading" id={rolesHeadingId}>
                Model roles
              </h3>
              {noBuilder()}
              {roles()}
            </section>
            <section
              aria-labelledby={flowsHeadingId}
              className="coordinator-model-routing__section"
            >
              <h3 className="coordinator-model-routing__heading" id={flowsHeadingId}>
                Flows
              </h3>
              {flows()}
            </section>
          </>
        )}
      </div>
      <OctantDialogFooter
        leading={
          <OctantButton
            onClick={() => {
              // Settings takes the dialog's place: left open under Settings it
              // would show roles as they were before the person edited them.
              props.onClose();
              props.onEditInSettings();
            }}
            type="button"
            variant="secondary"
          >
            Edit in Settings
          </OctantButton>
        }
      >
        <OctantButton onClick={props.onClose} ref={done} type="button" variant="solid">
          Done
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
