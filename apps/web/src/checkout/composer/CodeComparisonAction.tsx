import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ProjectSummary } from "@octant/contracts/projects";
import type { CodeComparisonChoice, ModelPickerSelection, PickerGroup } from "@octant/domain";
import { lazy, Suspense, useState } from "react";
import { useRegisterComposerMenuAction } from "../../composer/ComposerMenuActions";
import { providerModelLabel } from "../../providers/providerModelLabel";
import { OctantDialogPresence } from "../../ui/base/OctantDialogPresence";
import { Layers } from "../../ui/icons";

const CodeComparisonDialog = lazy(() => import("./CodeComparisonDialog"));

export function CodeComparisonAction(props: {
  readonly project: Extract<ProjectSummary, { readonly type: typeof THREAD_ROUTE.checkout }>;
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly models: ReadonlyArray<ModelPickerSelection>;
  readonly onOpenSettings?: (() => void) | undefined;
}) {
  const [initial, setInitial] = useState<ReadonlyArray<CodeComparisonChoice>>();
  useRegisterComposerMenuAction("preview-comparison", {
    label: "Preview comparison…",
    icon: <Layers aria-hidden="true" size={16} />,
    onSelect: () =>
      setInitial(
        props.models.map((model) => ({
          ...model,
          providerVersion: props.groups.find(
            (group) => group.instance.id === model.providerInstanceId,
          )?.instance.version,
          label: providerModelLabel(props.groups, model),
        })),
      ),
  });
  return (
    <OctantDialogPresence>
      {initial === undefined ? null : (
        <Suspense fallback={null}>
          <CodeComparisonDialog
            project={props.project}
            groups={props.groups}
            initial={initial}
            onOpenSettings={props.onOpenSettings}
            onClose={() => setInitial(undefined)}
          />
        </Suspense>
      )}
    </OctantDialogPresence>
  );
}
