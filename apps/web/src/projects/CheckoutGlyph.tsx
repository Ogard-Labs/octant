import type { ThreadCheckoutChip } from "../shell/navigationModel";
import { GitBranch, Worktree } from "../ui/icons";

/**
 * The mark beside a checkout's branch name. Only a worktree the host made for
 * the thread draws the linked folder: the folder a Project is bound to reports
 * as an existing worktree too, and its chip names a branch.
 */
export function CheckoutGlyph(props: { readonly checkout: ThreadCheckoutChip }) {
  return props.checkout.checkoutKind === "managed-worktree" ? (
    <Worktree aria-hidden="true" size={16} />
  ) : (
    <GitBranch aria-hidden="true" size={16} />
  );
}
