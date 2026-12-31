import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ProjectSummary } from "@octant/contracts/projects";
import {
  codeComparisonChoices,
  MAX_COMPARISON_CHECK_LENGTH,
  MAX_COMPARISON_MODELS,
  previewCodeComparison,
  type CodeComparisonChoice,
  type PickerGroup,
} from "@octant/domain";
import { useId, useMemo, useRef, useState } from "react";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantDialog } from "../../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../../ui/base/OctantDialogParts";
import {
  OctantField,
  OctantFieldDescription,
  OctantFieldError,
  OctantFieldGroup,
  OctantFieldLabel,
} from "../../ui/base/OctantField";
import { OctantSelectField } from "../../ui/base/OctantSelect";
import { OctantTextarea } from "../../ui/base/OctantTextarea";
import { useProviderRooms } from "../../usage/useProviderRooms";

interface CodeComparisonDialogProps {
  readonly project: Extract<ProjectSummary, { readonly type: typeof THREAD_ROUTE.checkout }>;
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly initial: ReadonlyArray<CodeComparisonChoice>;
  /** Opens Settings at Providers; absent where the composer has no such route. */
  readonly onOpenSettings?: (() => void) | undefined;
  readonly onClose: () => void;
}

function choiceId(choice: CodeComparisonChoice): string {
  return JSON.stringify([choice.providerInstanceId, choice.modelId, choice.providerVersion]);
}

export default function CodeComparisonDialog(props: CodeComparisonDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const modelsId = useId();
  const problemId = useId();
  const checkId = useId();
  const hintId = useId();
  const firstModel = useRef<HTMLButtonElement>(null);
  const [slots, setSlots] = useState<ReadonlyArray<CodeComparisonChoice | undefined>>(
    props.initial,
  );
  const [check, setCheck] = useState("");
  const rooms = useProviderRooms();
  const { groups, project } = props;
  const available = useMemo(() => {
    const limited = new Set(
      groups.flatMap(({ instance }) =>
        rooms.get(instance.id)?.standing === "limited" ? [instance.id] : [],
      ),
    );
    return codeComparisonChoices(groups, project.providerPolicy, limited);
  }, [groups, project.providerPolicy, rooms]);
  const { options, labelFor } = useMemo(() => {
    // A withdrawn account still needs to be distinguishable from a live namesake.
    const pairs = new Map<string, Set<string>>();
    for (const choice of [...available, ...slots]) {
      if (!choice) continue;
      const matching = pairs.get(choice.label) ?? new Set<string>();
      matching.add(JSON.stringify([choice.providerInstanceId, choice.modelId]));
      pairs.set(choice.label, matching);
    }
    const labelFor = (choice: CodeComparisonChoice) =>
      pairs.get(choice.label)?.size === 1
        ? choice.label
        : `${choice.label} (${choice.providerInstanceId.slice(-8)} · ${choice.modelId})`;
    const options = [
      { id: "", label: "No model" },
      ...available.map((choice) => ({
        id: choiceId(choice),
        label: labelFor(choice),
      })),
    ];
    return { options, labelFor };
  }, [available, slots]);
  const selected = slots.filter((choice) => choice !== undefined);
  const preview = previewCodeComparison(selected, available, check);
  // The refusal counts the chosen models alone. A pair can be chosen twice, so
  // the slot at fault is found by its place and not by what it holds.
  const problem =
    preview.kind === "refused" && "index" in preview
      ? slots.flatMap((choice, index) => (choice === undefined ? [] : [index]))[preview.index]
      : undefined;
  const invalidCheck =
    preview.kind === "refused" && (preview.reason === "too-long" || preview.reason === "multiline");
  // Nothing to compare yet, so no form. One with two choices or a check in it
  // stays while the models come and go: it holds what the person wrote.
  const tooFew = available.length < 2 && selected.length < 2 && check === "";
  const { onOpenSettings } = props;

  return (
    <OctantDialog
      open
      label="Preview comparison"
      labelledBy={titleId}
      describedBy={descriptionId}
      className="[--octant-dialog-width:var(--oct-dialog-md)] wrap-anywhere"
      initialFocus={firstModel}
      onClose={props.onClose}
    >
      <OctantDialogHeader
        title="Preview comparison"
        titleId={titleId}
        description={
          tooFew
            ? `A comparison needs two ready models. ${project.name} has ${available.length === 0 ? "none" : "one"}.`
            : "Nothing runs. Closing discards this setup and leaves your draft unchanged."
        }
        descriptionId={descriptionId}
        onClose={props.onClose}
      />
      {tooFew ? (
        onOpenSettings === undefined ? null : (
          <OctantDialogFooter>
            <OctantButton
              onClick={() => {
                props.onClose();
                onOpenSettings();
              }}
              type="button"
            >
              Set up a provider
            </OctantButton>
          </OctantDialogFooter>
        )
      ) : (
        <OctantFieldGroup>
          <OctantField role="group" aria-labelledby={modelsId}>
            <OctantFieldDescription id={modelsId}>
              Choose 2–4 different provider and model pairs for {project.name}.
            </OctantFieldDescription>
            {Array.from({ length: MAX_COMPARISON_MODELS }, (_, index) => {
              const choice = slots[index];
              const label = `Model ${index + 1}`;
              const value = choice === undefined ? "" : choiceId(choice);
              // The select clears a previously listed value when its option disappears.
              // Keep that exact choice until the person removes or replaces it.
              const slotOptions =
                choice && !options.some((option) => option.id === value)
                  ? [
                      ...options,
                      {
                        id: value,
                        label: `Choose again · ${labelFor(choice)}`,
                        disabled: true,
                      },
                    ]
                  : options;
              const wrong =
                choice !== undefined && index === problem && preview.kind === "refused"
                  ? preview.reason
                  : undefined;
              return (
                <OctantField
                  className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-x-4"
                  key={label}
                >
                  <span aria-hidden="true" className="text-[length:var(--oct-text-detail)]">
                    {label}
                  </span>
                  <OctantSelectField
                    aria-label={label}
                    {...(wrong === undefined
                      ? {}
                      : { "aria-describedby": problemId, "aria-invalid": true as const })}
                    {...(index === 0 ? { triggerRef: firstModel } : {})}
                    options={slotOptions}
                    value={value}
                    onValueChange={(id) => {
                      const next = available.find((candidate) => choiceId(candidate) === id);
                      if (id !== "" && next === undefined) return;
                      setSlots((current) => {
                        const updated = [...current];
                        updated[index] = next;
                        return updated;
                      });
                    }}
                  />
                  {choice === undefined || wrong === undefined ? null : (
                    <OctantFieldError className="col-start-2" id={problemId}>
                      {wrong === "duplicate"
                        ? `${labelFor(choice)} is selected twice. Choose a different pair.`
                        : wrong === "stale"
                          ? `The provider for ${labelFor(choice)} changed. Choose it again.`
                          : `${labelFor(choice)} is unavailable. Choose a different pair.`}
                    </OctantFieldError>
                  )}
                </OctantField>
              );
            })}
          </OctantField>
          <OctantField>
            <OctantFieldLabel htmlFor={checkId}>Optional check</OctantFieldLabel>
            {/* A text input silently joins pasted lines before validation. */}
            <OctantTextarea
              id={checkId}
              aria-describedby={hintId}
              aria-invalid={invalidCheck}
              className="max-h-[5rem]"
              rows={2}
              spellCheck={false}
              value={check}
              onChange={(event) => setCheck(event.currentTarget.value)}
            />
            {invalidCheck ? (
              <OctantFieldError id={hintId}>
                {preview.reason === "multiline"
                  ? "Keep the check on one line."
                  : `Shorten the check to ${MAX_COMPARISON_CHECK_LENGTH} characters or fewer.`}
              </OctantFieldError>
            ) : (
              <OctantFieldDescription id={hintId}>
                One line, up to {MAX_COMPARISON_CHECK_LENGTH} characters.
              </OctantFieldDescription>
            )}
          </OctantField>
          <OctantFieldDescription role="status">
            {preview.kind === "valid"
              ? `${preview.count} models selected. ${preview.hasCheck ? "One check per model." : "No check."}`
              : preview.reason !== "count"
                ? "Preview incomplete."
                : "Select at least two models."}
          </OctantFieldDescription>
        </OctantFieldGroup>
      )}
    </OctantDialog>
  );
}
