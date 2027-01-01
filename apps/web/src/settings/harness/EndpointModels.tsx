import type {
  HiddenProviderModelRef,
  ProviderModel,
  ProviderModelId,
  ProviderObservedState,
} from "@octant/contracts";
import { modelCarriesAppManagedTools } from "@octant/domain";
import { Fragment, useRef, useState } from "react";
import { ModelContextWindowField } from "../../providers/ModelContextWindowField";
import type { ProviderSettingsViewProps } from "../../providers/ProviderSettingsView";
import { readableModelId } from "../../providers/providerModelLabel";
import { VerifyModelTools } from "../../providers/VerifyModelTools";
import { OctantAlert } from "../../ui/base/OctantAlert";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantInput } from "../../ui/base/OctantInput";
import { OctantSwitch } from "../../ui/base/OctantSwitch";
import { OctantToggleGroup, OctantToggleGroupItem } from "../../ui/base/OctantToggleGroup";
import { SettingsCompactRow, SettingsFold } from "../primitives";
import type { ModelEndpointInstance } from "./endpointStatus";
import { modelFactsLine } from "./modelFacts";
import { ModelPriceFields } from "./ModelPriceFields";
import { runsOnPlan } from "./useEndpointStates";

type ModelFilter = "shown" | "hidden" | "all";

/** A list this long starts closed, so one service's catalog does not bury the rest of the page. */
const MODELS_OPEN_BY_DEFAULT = 12;

export interface EndpointWithModels {
  readonly instance: ModelEndpointInstance;
  /** Last observed facts, kept while a check runs; presentation only. */
  readonly observed: ProviderObservedState | undefined;
  /** While it is checked or read, its models are neither shown, hidden nor checked. */
  readonly disabled: boolean;
}

export interface EndpointModelsProps {
  readonly endpoints: ReadonlyArray<EndpointWithModels>;
  /** Puts each endpoint's models under its name, for a page that lists several endpoints. */
  readonly folded: boolean;
  readonly hiddenModels: ReadonlyArray<HiddenProviderModelRef>;
  readonly onHiddenModelsChange: ProviderSettingsViewProps["onHiddenModelsChange"];
  readonly onVerifyModelTools: ProviderSettingsViewProps["onVerifyModelTools"];
  /** Undefined where the window or price cannot be set from here. */
  readonly onModelContextWindowChange: ProviderSettingsViewProps["onModelContextWindowChange"];
  readonly onModelPriceChange: ProviderSettingsViewProps["onModelPriceChange"];
}

const modelKey = (instanceId: unknown, modelId: unknown) =>
  `${String(instanceId)} ${String(modelId)}`;

/** Why an endpoint that is on shows no models. */
function noModelsSentence({ instance, observed }: EndpointWithModels): string {
  if (observed === undefined) return "Octant lists its models after a check.";
  return instance.driverKind === "amazon-bedrock"
    ? "Its models are listed once it's signed in. Change them under Connection."
    : "It lists no models. Add the model IDs you use under Connection.";
}

/**
 * The models of one or more endpoints: one search and one filter over all of
 * them, and a row per model with whether it is offered, what it can do and,
 * opened by its name, its context window and price. An endpoint's own page
 * lists its models plainly; Octant Harness's page puts each endpoint's under
 * the endpoint's name.
 */
export function EndpointModels(props: EndpointModelsProps) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ModelFilter>("all");
  const [foldChoices, setFoldChoices] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [verifying, setVerifying] = useState<string>();
  /** What the last check or switch came to, where that is not plain from the row. */
  const [outcome, setOutcome] = useState<{
    readonly tone: "success" | "neutral" | "warning";
    readonly text: string;
  }>();
  // Shown as it is sent, and the next switch builds on it, so none undoes another.
  const [sentHidden, setSentHidden] = useState<ReadonlyArray<HiddenProviderModelRef>>();
  const newestSent = useRef(sentHidden);
  const hiddenModels = sentHidden ?? props.hiddenModels;
  const hidden = new Set(hiddenModels.map((ref) => modelKey(ref.providerInstanceId, ref.modelId)));
  const isHidden = (endpoint: EndpointWithModels, model: ProviderModel) =>
    hidden.has(modelKey(endpoint.instance.id, model.id));
  const modelsOf = (endpoint: EndpointWithModels) => endpoint.observed?.models ?? [];
  const total = props.endpoints.reduce((sum, endpoint) => sum + modelsOf(endpoint).length, 0);
  const hiddenTotal = props.endpoints.reduce(
    (sum, endpoint) => sum + modelsOf(endpoint).filter((model) => isHidden(endpoint, model)).length,
    0,
  );
  const search = query.trim().toLowerCase();
  const asked = query !== "" || filter !== "all";
  // With no model at any endpoint there is nothing to narrow, and each endpoint says why.
  const narrowed = asked && total > 0;
  const rowsOf = (endpoint: EndpointWithModels) =>
    modelsOf(endpoint).filter((model) => {
      if (filter !== "all" && isHidden(endpoint, model) !== (filter === "hidden")) return false;
      return `${model.displayName} ${model.id}`.toLowerCase().includes(search);
    });
  const listed = props.endpoints
    .map((endpoint) => ({ endpoint, rows: rowsOf(endpoint) }))
    // A search or a filter leaves out the endpoints it finds nothing at.
    .filter(({ rows }) => !narrowed || rows.length > 0);

  const setShown = (endpoint: EndpointWithModels, modelId: ProviderModelId, shown: boolean) => {
    const key = modelKey(endpoint.instance.id, modelId);
    const next = hiddenModels.filter(
      (ref) => modelKey(ref.providerInstanceId, ref.modelId) !== key,
    );
    if (!shown) next.push({ providerInstanceId: endpoint.instance.id, modelId });
    newestSent.current = next;
    setSentHidden(next);
    setOutcome(undefined);
    void props.onHiddenModelsChange(next).then((taken) => {
      // A later switch carries this change with it, and its answer stands for both.
      if (newestSent.current !== next) return;
      setSentHidden(undefined);
      if (!taken) {
        setOutcome({ tone: "warning", text: "Couldn't save what the model picker shows." });
      }
    });
  };
  const verify = (endpoint: EndpointWithModels, modelId: ProviderModelId) => {
    setVerifying(modelKey(endpoint.instance.id, modelId));
    setOutcome(undefined);
    void props
      .onVerifyModelTools(endpoint.instance.id, modelId)
      .then((verified) => {
        setOutcome(
          verified === "supported"
            ? { tone: "success", text: `${String(modelId)} can use Octant's tools.` }
            : verified === "unsupported"
              ? {
                  tone: "neutral",
                  text: `${String(modelId)} answered without calling a tool. Tools stay off.`,
                }
              : {
                  tone: "warning",
                  text: `Octant couldn't verify ${String(modelId)}. Try again later.`,
                },
        );
      })
      .finally(() => setVerifying(undefined));
  };

  const list = (endpoint: EndpointWithModels, rows: ReadonlyArray<ProviderModel>) => (
    <ul aria-label={`${endpoint.instance.displayName} models`} className="endpoint-models__list">
      {rows.map((model) => (
        <ModelRow
          endpoint={endpoint}
          hidden={isHidden(endpoint, model)}
          key={String(model.id)}
          model={model}
          onModelContextWindowChange={props.onModelContextWindowChange}
          onModelPriceChange={props.onModelPriceChange}
          onShownChange={(shown) => setShown(endpoint, model.id, shown)}
          onVerify={() => verify(endpoint, model.id)}
          verifying={verifying}
        />
      ))}
    </ul>
  );
  // The note explains the Verify tools button, so it shows only while a row
  // that is on the page carries one.
  const unverified = listed.filter(({ endpoint, rows }) =>
    rows.some((model) => withoutTools(endpoint, model)),
  );

  return (
    <>
      {total === 0 && !asked ? null : (
        <>
          <div className="endpoint-models__tools">
            <OctantInput
              aria-label={
                props.folded
                  ? "Search models"
                  : `Search ${props.endpoints[0]?.instance.displayName ?? ""} models`
              }
              className="endpoint-models__search"
              onChange={(event) => setQuery(event.currentTarget.value)}
              placeholder={`Search ${total} ${total === 1 ? "model" : "models"}`}
              type="search"
              value={query}
            />
            <OctantToggleGroup<ModelFilter>
              aria-label="Which models to list"
              className="endpoint-models__filter"
              onValueChange={(value) => {
                const next = value[0];
                if (next !== undefined) setFilter(next);
              }}
              value={[filter]}
            >
              <OctantToggleGroupItem value="shown">
                Shown {total - hiddenTotal}
              </OctantToggleGroupItem>
              <OctantToggleGroupItem value="hidden">Hidden {hiddenTotal}</OctantToggleGroupItem>
              <OctantToggleGroupItem value="all">All</OctantToggleGroupItem>
            </OctantToggleGroup>
          </div>
          <div aria-live="polite" className="endpoint-models__status">
            {outcome === undefined ? null : (
              <OctantAlert layout="row" role="status" tone={outcome.tone}>
                {outcome.text}
              </OctantAlert>
            )}
          </div>
        </>
      )}
      {narrowed && listed.length === 0 ? (
        // The filter can empty the list as the search can, so the way back
        // clears both and is named for what is set.
        <p className="endpoint-models__none" role="status">
          No models match.{" "}
          <OctantButton
            onClick={() => {
              setQuery("");
              setFilter("all");
            }}
            type="button"
            variant="link"
          >
            {filter === "all" ? "Clear search" : "Clear filters"}
          </OctantButton>
        </p>
      ) : (
        listed.map(({ endpoint, rows }) => {
          const all = modelsOf(endpoint);
          const body =
            all.length === 0 ? (
              <p className="endpoint-models__none">{noModelsSentence(endpoint)}</p>
            ) : (
              list(endpoint, rows)
            );
          const id = String(endpoint.instance.id);
          if (!props.folded) return <Fragment key={id}>{body}</Fragment>;
          const open = narrowed || (foldChoices.get(id) ?? all.length <= MODELS_OPEN_BY_DEFAULT);
          return (
            <SettingsFold
              key={id}
              onOpenChange={(next) => {
                // A search holds every fold open; what the person had chosen comes back after it.
                if (!narrowed) setFoldChoices((current) => new Map(current).set(id, next));
              }}
              open={open}
              state={foldState(all.length, all.filter((model) => isHidden(endpoint, model)).length)}
              title={endpoint.instance.displayName}
            >
              {open ? body : null}
            </SettingsFold>
          );
        })
      )}
      {unverified.length === 0 ? null : (
        <p className="endpoint-models__none">
          {unverified.every(({ endpoint }) => endpoint.instance.driverKind === "ollama")
            ? "Verify tools sends one request, which Ollama runs on this computer."
            : "Verify tools sends one request, which the service may bill."}
        </p>
      )}
    </>
  );
}

/** `12 models`, `312 models, 300 hidden`. */
function foldState(models: number, hidden: number): string {
  if (models === 0) return "No models";
  const count = `${models} ${models === 1 ? "model" : "models"}`;
  return hidden === 0 ? count : `${count}, ${hidden} hidden`;
}

function withoutTools({ observed }: EndpointWithModels, model: ProviderModel): boolean {
  return observed !== undefined && !modelCarriesAppManagedTools(observed, model.id);
}

function ModelRow(props: {
  readonly endpoint: EndpointWithModels;
  readonly model: ProviderModel;
  readonly hidden: boolean;
  readonly verifying: string | undefined;
  readonly onVerify: () => void;
  readonly onShownChange: (shown: boolean) => void;
  readonly onModelContextWindowChange: EndpointModelsProps["onModelContextWindowChange"];
  readonly onModelPriceChange: EndpointModelsProps["onModelPriceChange"];
}) {
  const { endpoint, model, onModelContextWindowChange, onModelPriceChange } = props;
  const { instance, observed, disabled } = endpoint;
  const noTools = withoutTools(endpoint, model);
  // The host also runs the check by itself the first time a model is used,
  // with nobody at this page; what it found is said here, where a check run
  // from this page says its result.
  const lastCheck = noTools
    ? observed?.toolChecks?.find((check) => String(check.modelId) === String(model.id))
    : undefined;
  const editable = onModelContextWindowChange !== undefined || onModelPriceChange !== undefined;
  const onPlan = runsOnPlan(instance);
  const facts = modelFactsLine(model, onPlan);
  return (
    <li className="endpoint-models__row">
      <SettingsCompactRow
        {...(editable
          ? {
              detail: (
                <div className="model-fields">
                  {onModelContextWindowChange === undefined ? null : (
                    <div className="model-field">
                      <span aria-hidden="true" className="model-field__label">
                        Context window
                      </span>
                      <ModelContextWindowField
                        model={model}
                        onChange={(contextWindow) =>
                          onModelContextWindowChange(instance.id, model.id, contextWindow)
                        }
                      />
                    </div>
                  )}
                  {onModelPriceChange === undefined ? null : (
                    <ModelPriceFields
                      model={model}
                      onChange={(price) => onModelPriceChange(instance.id, model.id, price)}
                      onPlan={onPlan}
                    />
                  )}
                </div>
              ),
            }
          : {})}
        label={readableModelId(model.displayName)}
        {...(facts === undefined ? {} : { meta: facts })}
        tooltip={String(model.id)}
      >
        {model.inputModalities.includes("image") ? (
          <span className="endpoint-tag">Reads images</span>
        ) : null}
        {noTools ? (
          <VerifyModelTools
            disabled={disabled || props.verifying !== undefined}
            onVerify={props.onVerify}
            subject={model.displayName}
            verifying={props.verifying === modelKey(instance.id, model.id)}
          />
        ) : null}
        <OctantSwitch
          checked={!props.hidden}
          disabled={disabled}
          label={`Show ${model.displayName} in the model picker`}
          onCheckedChange={props.onShownChange}
        />
      </SettingsCompactRow>
      {lastCheck === undefined ? null : (
        <p className="endpoint-detail__note endpoint-models__check">
          Last tool check: {lastCheck.message}
          {lastCheck.outcome === "failed"
            ? " Octant tries again the next time this model is used."
            : ""}
        </p>
      )}
    </li>
  );
}
