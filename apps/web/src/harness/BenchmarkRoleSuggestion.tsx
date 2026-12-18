import { useEffect, useState } from "react";
import type { BenchmarksClient } from "@octant/client-runtime";
import {
  MAX_NATIVE_HARNESS_SLOT_CANDIDATES,
  type BenchmarkAdviceResponse,
  type BenchmarkModelAdvice,
  type BenchmarkSuiteId,
} from "@octant/contracts";
import {
  findPickerModel,
  isDraftSelectionSelectable,
  MODEL_ROLE_NEEDS,
  type PickerGroup,
} from "@octant/domain";
import { findSupportedReasoningOption } from "../providers/ComposerModelPicker";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantSelectField } from "../ui/base/OctantSelect";

type SuiteChoices = ReadonlyArray<{ readonly id: BenchmarkSuiteId; readonly label: string }>;

/**
 * What one benchmark suite would put in each role, ranked by its results and
 * kept to the models each role can use. Settings asks it for every role at
 * once, from Suggest all's menu.
 */
export function BenchmarkRoleSuggestion(props: {
  readonly client: Pick<BenchmarksClient, "listSuites" | "advice">;
  readonly roles: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly onAccept: (
    picks: ReadonlyArray<{
      readonly roleId: string;
      readonly models: ReadonlyArray<BenchmarkModelAdvice>;
    }>,
  ) => void;
  readonly onCancel: () => void;
  readonly disabled: boolean;
}) {
  const { client } = props;
  const [suites, setSuites] = useState<SuiteChoices>();
  const [suiteId, setSuiteId] = useState<BenchmarkSuiteId>();
  const [ranked, setRanked] = useState<BenchmarkAdviceResponse["suites"][number]>();
  const [message, setMessage] = useState<string>();

  useEffect(() => {
    let live = true;
    void client.listSuites().then(
      ({ suites }) => {
        if (live) setSuites(suites.map((suite) => ({ id: suite.suiteId, label: suite.name })));
      },
      () => {
        if (live) setMessage("Benchmark suites are unavailable.");
      },
    );
    return () => {
      live = false;
    };
  }, [client]);
  useEffect(() => {
    if (suiteId === undefined) return;
    let live = true;
    void client.advice({ suiteId }).then(
      ({ suites }) => {
        if (!live) return;
        const suite = suites[0];
        if (suite === undefined) setMessage("That benchmark suite is no longer available.");
        else setRanked(suite);
      },
      () => {
        if (live) setMessage("Benchmark suggestions are unavailable.");
      },
    );
    return () => {
      live = false;
    };
  }, [client, suiteId]);

  const rankedModels =
    ranked !== undefined && suiteId !== undefined && String(ranked.suiteId) === String(suiteId)
      ? ranked.models
      : [];
  const picks = props.roles.map((role) => ({
    role,
    models: modelsForRole(role.id, rankedModels, props.groups),
  }));
  const usable = picks.some((pick) => pick.models.length > 0);
  const single = props.roles.length === 1 ? props.roles[0] : undefined;
  return (
    <OctantConfirmDialog
      title={
        single === undefined
          ? "Suggestions from my benchmarks"
          : `Benchmark suggestions for ${single.label}`
      }
      confirmDisabled={props.disabled || !usable}
      confirmLabel="Use these models"
      onCancel={props.onCancel}
      onConfirm={() =>
        props.onAccept(
          picks
            .filter((pick) => pick.models.length > 0)
            .map((pick) => ({
              roleId: pick.role.id,
              models: pick.models.map(({ model }) => model),
            })),
        )
      }
      details={
        <>
          {suites === undefined || suites.length === 0 ? null : (
            <OctantSelectField
              aria-label="Benchmark suite"
              options={[{ id: "", label: "Choose a suite" }, ...suites]}
              value={suiteId ?? ""}
              onValueChange={(id) => {
                setMessage(undefined);
                setRanked(undefined);
                setSuiteId(suites.find((suite) => String(suite.id) === id)?.id);
              }}
            />
          )}
          {message !== undefined ? <p role="status">{message}</p> : null}
          {suites === undefined && message === undefined ? (
            <p role="status">Loading suites…</p>
          ) : null}
          {suites?.length === 0 ? <p>No benchmark suites yet.</p> : null}
          {suiteId !== undefined && ranked === undefined && message === undefined ? (
            <p role="status">Reading results…</p>
          ) : null}
          {ranked !== undefined && !usable ? (
            <p>No available models passed this suite’s bar.</p>
          ) : null}
          {!usable
            ? null
            : picks.map(({ role, models }) =>
                single === undefined && models.length === 0 ? (
                  <p className="oct-meta" key={role.id}>
                    <strong>{role.label}</strong> stays as it is: no model it can use passed.
                  </p>
                ) : (
                  <div key={role.id}>
                    {single === undefined ? <strong>{role.label}</strong> : null}
                    <ol
                      aria-label={
                        single === undefined
                          ? `Ranked benchmark models for ${role.label}`
                          : "Ranked benchmark models"
                      }
                    >
                      {models.map(({ model, displayName }) => (
                        <li key={`${model.providerInstanceId}:${model.modelId}`}>
                          {displayName}
                          {model.effort === undefined ? "" : ` (${model.effort} effort)`} ·{" "}
                          {model.runAt.slice(0, 10)}
                          {model.costPerPass === undefined ? " · Cost not reported" : ""}
                          {model.stale ? " · Stale" : ""}
                        </li>
                      ))}
                    </ol>
                  </div>
                ),
              )}
        </>
      }
    >
      {single === undefined
        ? "Accepting replaces each listed role’s models in the order shown."
        : "Accepting replaces this role’s candidates in the order shown."}
    </OctantConfirmDialog>
  );
}

/** A suite's ranking kept to what one role can use, at most a role's worth. */
function modelsForRole(
  roleId: string,
  ranked: ReadonlyArray<BenchmarkModelAdvice>,
  groups: ReadonlyArray<PickerGroup>,
): ReadonlyArray<{ readonly model: BenchmarkModelAdvice; readonly displayName: string }> {
  const need = MODEL_ROLE_NEEDS.find((entry) => entry.roleId === roleId);
  return ranked
    .flatMap((model) => {
      const picker = findPickerModel(groups, model);
      if (
        picker === undefined ||
        !isDraftSelectionSelectable(groups, model) ||
        (need?.needsTools === true && !picker.toolCapable) ||
        (need?.needsImages === true && !picker.model.inputModalities.includes("image"))
      ) {
        return [];
      }
      const supported = findSupportedReasoningOption(picker.model.options, model.effort);
      const { effort: _dropped, ...withoutEffort } = model;
      const validated: BenchmarkModelAdvice =
        supported === undefined ? withoutEffort : { ...withoutEffort, effort: supported.value };
      return [{ model: validated, displayName: picker.model.displayName }];
    })
    .slice(0, MAX_NATIVE_HARNESS_SLOT_CANDIDATES);
}
