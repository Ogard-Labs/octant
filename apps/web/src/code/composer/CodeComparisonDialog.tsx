import type { ProjectSummary } from "@octant/contracts/projects";
import {
  codeComparisonChoices,
  MAX_COMPARISON_CHECK_LENGTH,
  MAX_COMPARISON_MODELS,
  previewCodeComparison,
  type CodeComparisonChoice,
  type PickerGroup,
} from "@octant/domain";
import { useId, useMemo, useState } from "react";
import { OctantDialog } from "../../ui/base/OctantDialog";
import { OctantDialogHeader } from "../../ui/base/OctantDialogParts";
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
  readonly project: Extract<ProjectSummary, { readonly type: "code" }>;
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly initial: ReadonlyArray<CodeComparisonChoice>;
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
  const options = useMemo(() => {
    // Two accounts can have the same name and list identically named models.
    const labels = new Map<string, number>();
    for (const { label } of available) labels.set(label, (labels.get(label) ?? 0) + 1);
    return [
      { id: "", label: "No model" },
      ...available.map((choice) => ({
        id: choiceId(choice),
        label:
          labels.get(choice.label) === 1
            ? choice.label
            : `${choice.label} (${choice.providerInstanceId.slice(-8)} · ${choice.modelId})`,
      })),
    ];
  }, [available]);
  const selected = slots.filter((choice) => choice !== undefined);
  const preview = previewCodeComparison(selected, available, check);
  const problem =
    preview.kind === "refused" && "index" in preview ? selected[preview.index] : undefined;
  const invalidCheck =
    preview.kind === "refused" && (preview.reason === "too-long" || preview.reason === "multiline");

  return (
    <OctantDialog
      open
      label="Preview comparison"
      labelledBy={titleId}
      describedBy={descriptionId}
      className="[--octant-dialog-width:560px] wrap-anywhere"
      onClose={props.onClose}
    >
      <OctantDialogHeader
        title="Preview comparison"
        titleId={titleId}
        description="Nothing runs. Closing discards this setup and leaves your draft unchanged."
        descriptionId={descriptionId}
        onClose={props.onClose}
      />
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
                      label: `Choose again · ${choice.label}`,
                      disabled: true,
                    },
                  ]
                : options;
            return (
              <OctantSelectField
                key={label}
                aria-label={label}
                {...(choice && choice === problem ? { "aria-describedby": problemId } : {})}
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
            );
          })}
          {problem && preview.kind === "refused" ? (
            <OctantFieldError id={problemId}>
              {preview.reason === "duplicate"
                ? `${problem.label} is selected twice. Choose a different pair.`
                : preview.reason === "stale"
                  ? `The provider for ${problem.label} changed. Choose it again.`
                  : `${problem.label} is unavailable. Choose a different pair.`}
            </OctantFieldError>
          ) : null}
        </OctantField>
        <OctantField>
          <OctantFieldLabel htmlFor={checkId}>Optional check</OctantFieldLabel>
          {/* A text input silently joins pasted lines before validation. */}
          <OctantTextarea
            id={checkId}
            aria-describedby={hintId}
            aria-invalid={invalidCheck}
            className="h-16"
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
              : available.length < 2
                ? "Fewer than two models are ready for this Project."
                : "Select at least two models."}
        </OctantFieldDescription>
      </OctantFieldGroup>
    </OctantDialog>
  );
}
