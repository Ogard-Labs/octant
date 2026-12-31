import type { ProviderInstanceId } from "@octant/contracts/providers";
import { useId, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";

export interface MoveToAccountChoice {
  readonly id: ProviderInstanceId;
  readonly name: string;
}

export interface MoveToAccountDialogProps {
  /** Other ready accounts of the thread's provider that offer its model. */
  readonly accounts: ReadonlyArray<MoveToAccountChoice>;
  /**
   * The provider's own session can be copied between its accounts
   * (`providerCopiesSessionBetweenAccounts`). Without it the host never tries,
   * and the move is a text handoff like a provider change.
   */
  readonly copiesSession: boolean;
  /**
   * The listed account that already holds this conversation's session
   * (`accountMoveContinuesOn`). A move there continues it: nothing is copied
   * and nothing is handed over, so the dialog says so for that account.
   */
  readonly continuesOn?: ProviderInstanceId | undefined;
  /** Moves the thread; resolves to the host's refusal, or undefined when it moved. */
  readonly onMove: (providerInstanceId: ProviderInstanceId) => Promise<string | undefined>;
  readonly onClose: () => void;
}

/**
 * Moves a thread to another account of the same provider. The move is the
 * person's: the next message continues on that account. Where the provider's
 * session can be copied, it runs on that session when the host could copy it
 * and with the conversation handed over as text when it could not; the host
 * only knows which on that turn, so the dialog promises neither. Every other
 * provider starts a new session from text, and the dialog says so: told a
 * session might come along, the person was promised a copy the host never
 * tries.
 */
export function MoveToAccountDialog(props: MoveToAccountDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | undefined>(undefined);

  async function move(providerInstanceId: ProviderInstanceId): Promise<void> {
    if (busy) return;
    setBusy(true);
    setRefusal(undefined);
    try {
      const refused = await props.onMove(providerInstanceId);
      if (refused === undefined) props.onClose();
      else setRefusal(refused);
    } catch {
      setRefusal("Could not move the conversation. Nothing changed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function requestClose() {
    if (!busy) props.onClose();
  }

  const holder =
    props.continuesOn === undefined
      ? undefined
      : props.accounts.find((account) => String(account.id) === String(props.continuesOn));

  return (
    <OctantDialog
      className="project-dialog"
      describedBy={descriptionId}
      label="Move to account"
      labelledBy={titleId}
      onClose={requestClose}
      open
      popupId="move-to-account-dialog"
    >
      <OctantDialogHeader title="Move to account" titleId={titleId} />
      <p id={descriptionId}>
        {holder !== undefined && props.accounts.length === 1
          ? `Your next message continues on ${holder.name}, in the session this conversation already has there. Nothing is handed over.`
          : `${
              props.copiesSession
                ? "Your next message continues on the account you pick. The provider's own session is copied there when it can be; otherwise this conversation is handed over as text, and hidden reasoning, tool activity and the current session stay behind. The transcript marks the move either way."
                : "Your next message starts a new session on the account you pick, with this conversation handed over as text. Hidden reasoning, tool activity and the current session stay behind, and the transcript marks the handoff."
            }${
              holder === undefined
                ? ""
                : ` ${holder.name} already holds this conversation's session: your next message continues it there, and nothing is handed over.`
            }`}
      </p>
      <ul aria-label="Accounts" className="move-to-project__list">
        {props.accounts.map((account) => (
          <li key={String(account.id)}>
            <OctantButton
              disabled={busy}
              onClick={() => void move(account.id)}
              type="button"
              variant="ghost"
            >
              {account.name}
            </OctantButton>
          </li>
        ))}
      </ul>
      <OctantDialogFooter>
        <OctantButton disabled={busy} onClick={requestClose} type="button" variant="secondary">
          Cancel
        </OctantButton>
      </OctantDialogFooter>
      {refusal === undefined ? null : <OctantAlert tone="danger">{refusal}</OctantAlert>}
    </OctantDialog>
  );
}
