import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import {
  DEFAULT_REVIEW_FLOWS_BOUNDS,
  DEFAULT_REVIEW_FLOWS_USE_IN,
  type ReviewFlowsBoundName,
  type ReviewFlowsDocument,
  type ReviewFlowsUseIn,
} from "@octant/contracts/review-flows";
import { reviewFlowsBounds, reviewFlowsUseIn } from "@octant/domain/review-flows-policy";
import { SettingRow, SettingsFold } from "../settings/primitives";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantNumberStepper } from "../ui/base/OctantNumberStepper";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { changedBounds } from "./reviewFlowEdits";

const USE_IN_LABEL = "Use flows in";
const USE_IN_OPTIONS: ReadonlyArray<{ readonly id: ReviewFlowsUseIn; readonly label: string }> = [
  { id: "coordinator-threads", label: "Coordinator threads" },
  { id: THREAD_PROTOCOL.everyCheckoutThread, label: "Every general thread" },
];
const USE_IN_DEFAULT_LABEL =
  USE_IN_OPTIONS.find((option) => option.id === DEFAULT_REVIEW_FLOWS_USE_IN)?.label ?? "";

/**
 * The six bounds as rows. Each has a default and no ceiling; the first five
 * are at least 1, and the sixth may be 0, which reports a failed check at once.
 */
export const REVIEW_FLOW_LIMITS: ReadonlyArray<{
  readonly bound: ReviewFlowsBoundName;
  readonly settingId: string;
  readonly label: string;
  readonly description: string;
  readonly min: number;
}> = [
  {
    bound: "flows",
    settingId: "review-flows-limit-flows",
    label: "Flows",
    description: "How many flows there may be.",
    min: 1,
  },
  {
    bound: "stepsPerFlow",
    settingId: "review-flows-limit-steps",
    label: "Steps in a flow",
    description: "How many steps one flow may have.",
    min: 1,
  },
  {
    bound: "stagesPerStep",
    settingId: "review-flows-limit-stages",
    label: "Stages in a step",
    description: "How many stages may stand side by side in one step.",
    min: 1,
  },
  {
    bound: "otherChecks",
    settingId: "review-flows-limit-other-checks",
    label: "Checks outside the flows",
    description: "How many checks there may be outside the flows.",
    min: 1,
  },
  {
    bound: "blockCharacters",
    settingId: "review-flows-limit-size",
    label: "Size of the flows",
    description: "How many characters the flows may take as a thread receives them.",
    min: 1,
  },
  {
    bound: "fixesAfterFailedCheck",
    settingId: "review-flows-limit-fixes",
    label: "Fixes after a failed check",
    description: "How many times a builder is told to fix a failed check and run it again.",
    min: 0,
  },
];

/** Which threads read flows, then the fold that holds the six bounds. */
export function ReviewFlowLimits(props: {
  readonly document: ReviewFlowsDocument;
  readonly canChange: boolean;
  /** Whether a change to the document is on its way to the host. */
  readonly saving: boolean;
  readonly focusedSetting: string | undefined;
  /** A bound the host said a change to the limits ran into. */
  readonly problem: string | undefined;
  readonly onUseIn: (useIn: ReviewFlowsUseIn) => void;
  readonly onBound: (bound: ReviewFlowsBoundName, value: number) => void;
}) {
  const useIn = reviewFlowsUseIn(props.document);
  const bounds = reviewFlowsBounds(props.document);
  const changed = changedBounds(props.document).length;
  const focusedLimit = REVIEW_FLOW_LIMITS.some((limit) => limit.settingId === props.focusedSetting);
  return (
    <div className="setgroup">
      <SettingRow
        atDefault={useIn === DEFAULT_REVIEW_FLOWS_USE_IN}
        defaultValue={USE_IN_DEFAULT_LABEL}
        description="Which threads are checked, each check using model requests."
        more="A thread you start yourself is checked only when its agents use model roles."
        focused={props.focusedSetting === "review-flows-use-in"}
        label={USE_IN_LABEL}
        scope="host"
        settingId="review-flows-use-in"
      >
        <OctantSelectField
          aria-label={USE_IN_LABEL}
          className="settings-view__select window-no-drag"
          disabled={!props.canChange}
          onValueChange={(value) => {
            const next = USE_IN_OPTIONS.find((option) => option.id === value)?.id;
            if (next !== undefined && next !== useIn) props.onUseIn(next);
          }}
          options={USE_IN_OPTIONS}
          popupAlign="end"
          value={useIn}
        />
      </SettingRow>
      <SettingsFold
        defaultOpen={focusedLimit}
        focused={props.focusedSetting === "review-flows-limits"}
        settingId="review-flows-limits"
        state={changed === 0 ? "Defaults" : `${String(changed)} changed`}
        title="Limits"
      >
        {REVIEW_FLOW_LIMITS.map((limit) => (
          <SettingRow
            atDefault={bounds[limit.bound] === DEFAULT_REVIEW_FLOWS_BOUNDS[limit.bound]}
            defaultValue={String(DEFAULT_REVIEW_FLOWS_BOUNDS[limit.bound])}
            description={limit.description}
            focused={props.focusedSetting === limit.settingId}
            key={limit.bound}
            label={limit.label}
            scope="host"
            settingId={limit.settingId}
          >
            {props.canChange ? (
              <OctantNumberStepper
                field
                label={limit.label}
                max={Number.MAX_SAFE_INTEGER}
                min={limit.min}
                onChange={(value) => {
                  if (value !== bounds[limit.bound]) props.onBound(limit.bound, value);
                }}
                saved={!props.saving}
                value={bounds[limit.bound]}
              />
            ) : (
              <span className="review-flows__limit-value">{String(bounds[limit.bound])}</span>
            )}
          </SettingRow>
        ))}
        {props.problem === undefined ? null : (
          <OctantFieldError className="review-flows__problem">{props.problem}</OctantFieldError>
        )}
      </SettingsFold>
    </div>
  );
}
