import { useMemo, type ReactNode } from "react";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  moveMessageKey,
  moveReviewDestination,
  movedThreadRoute,
  resolveMoveComputer,
  moveComputerOptions,
  type MoveComputer,
} from "@octant/domain/thread-move-prompt";
import { ComputerLinkReview } from "../../host/ComputerLinkReview";
import { MoveLinkReview } from "../../host/MoveLinkReview";
import { useHostFederationStack } from "../../host/useHostFederationLifecycle";
import { getInjectedHostBridge, hubAdministrationOf } from "../../shell/hostBridge";
import { AskAnswer, OctantApprovalCard } from "../../ui/base/OctantApprovalCard";
import { OctantSelectField } from "../../ui/base/OctantSelect";
import { MoveProjectPicker } from "./MoveProjectPicker";
import { ConfirmMove, PersonalMoveControls } from "./PersonalMoveControls";
import type { PersonalMoveControl } from "./usePersonalMove";
import "../../styles/thread-move-computer.css";

export default function InlineMoveCard({
  transfer,
  computers,
  mode,
}: {
  readonly transfer: PersonalMoveControl;
  readonly computers: readonly MoveComputer[];
  readonly mode: ThreadRoute;
}) {
  const stack = useHostFederationStack();
  const hub = useMemo(() => hubAdministrationOf(getInjectedHostBridge()), []);
  const { inline, result, busy, openInline } = transfer;
  if (!inline || !openInline) return null;
  const { prompt, close } = inline;
  const allowed = transfer.computers ?? [];
  const requested = prompt && resolveMoveComputer(computers, prompt.target);
  const destination =
    moveReviewDestination(result) ?? transfer.handover?.destination ?? requested?.memberId;
  const chosen = computers.find((item) => item.memberId === destination);
  const canMove = (id: string) => allowed.some((item) => item.memberId === id);
  function picker(disabled: boolean) {
    if (!computers.length) return null;
    return (
      <OctantSelectField
        aria-label="Destination computer"
        placeholder="Choose a computer"
        disabled={disabled}
        options={moveComputerOptions(computers).map(({ memberId, label }) => ({
          id: memberId,
          label,
          ...(!canMove(memberId) ? { choiceDetail: "Link required" } : {}),
        }))}
        value={chosen?.memberId ?? ""}
        onValueChange={(memberId) => {
          if (!computers.some((item) => item.memberId === memberId)) return;
          openInline?.({ target: { memberId }, continuing: false });
        }}
      />
    );
  }
  const cancel = (disabled: boolean) => (
    <AskAnswer tone="way-out" disabled={disabled} onClick={close}>
      Not now
    </AskAnswer>
  );
  function card(summary: string, body: ReactNode, action?: ReactNode, saving = false) {
    return (
      <OctantApprovalCard
        kind="proposal"
        label="Move a thread"
        summary={summary}
        actions={
          <>
            {cancel(busy || saving)}
            {action}
          </>
        }
      >
        <div className="environment-move__review" aria-busy={busy || saving}>
          {picker(busy || saving)}
          {body}
        </div>
      </OctantApprovalCard>
    );
  }
  const title = "Move this thread to another computer?";
  if (transfer.preparingPrompt || !result)
    return card(
      title,
      <span role="status">
        {busy ? "Checking what moves…" : "Couldn’t check the move. Try again."}
      </span>,
    );
  if (result.status === "preview") {
    return (
      <ConfirmMove
        key={moveMessageKey(result)}
        preview={result}
        transfer={transfer}
        stack={mode === movedThreadRoute(result) ? stack : undefined}
        back={cancel(busy)}
        picker={
          <>
            {picker(busy) ?? <span>{result.name}</span>}
            {transfer.projects && result.projectChoice && (
              <MoveProjectPicker
                result={transfer.projects}
                selected={result.projectChoice.projectId}
                disabled={busy}
                onChoose={(projectChoice) =>
                  void transfer.run({
                    kind: "preview",
                    destination: result.destination,
                    projectChoice,
                  })
                }
              />
            )}
          </>
        }
      />
    );
  }
  if (
    chosen &&
    !canMove(chosen.memberId) &&
    hub &&
    !busy &&
    !transfer.handover &&
    (result.status === "available" || result.status === "refused")
  ) {
    const { memberId, name } = chosen;
    return (
      <ComputerLinkReview
        key={memberId}
        hub={hub}
        from={{ id: "local", kind: "this-computer", displayName: "This computer" }}
        to={{ id: memberId, kind: "remote", displayName: name }}
        onMovesEnabled={() =>
          openInline({
            target:
              prompt && "projectId" in prompt.target && prompt.target.memberId === memberId
                ? prompt.target
                : { memberId },
            continuing: prompt?.continuing === true,
          })
        }
        renderMove={(fields, submit, saving) =>
          card(
            "Link " + name + " to move this thread?",
            fields,
            <AskAnswer grantsAccess tone="proceed" disabled={!submit} onClick={submit}>
              {saving ? "Linking…" : "Link and move"}
            </AskAnswer>,
            saving,
          )
        }
      />
    );
  }
  const pick =
    result.status === "available" || (result.status === "refused" && !chosen && !transfer.handover);
  return card(
    title,
    pick ? (
      <>
        {result.status === "refused" && <span role="status">{result.message}</span>}
        {!computers.length && (
          <span>Pair a computer or check move permissions in Computers &amp; devices.</span>
        )}
        <MoveLinkReview
          available={computers.map((item) => item.memberId)}
          onReady={() => openInline(prompt)}
        />
      </>
    ) : (
      <PersonalMoveControls mode={mode} transfer={transfer} />
    ),
  );
}
