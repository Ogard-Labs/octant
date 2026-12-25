import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";

const NAMES = new Intl.ListFormat("en", { type: "conjunction" });

/**
 * Asked before a role of the person's own is removed while review flows name
 * it. Roles and flows are separate records, so the role can go; the flows are
 * named so the person knows which stages are left to choose a role again.
 */
export function ModelRoleRemovalConfirm(props: {
  readonly label: string;
  /** Where review flows name the role: its flows in their order, then the checks outside them. */
  readonly flows: ReadonlyArray<string>;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}) {
  return (
    <OctantConfirmDialog
      confirmLabel="Remove role"
      destructive
      onCancel={props.onCancel}
      onConfirm={props.onConfirm}
      title={`Remove ${props.label}?`}
    >
      This role does checks in {NAMES.format(props.flows)}. Each stage that names it will read
      Choose a role until you pick another.
    </OctantConfirmDialog>
  );
}
