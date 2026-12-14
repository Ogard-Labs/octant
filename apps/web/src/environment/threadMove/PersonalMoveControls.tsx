import { continuationLink } from "../../continuity/continuationLink";
import { useHostFederationStack } from "../../host/useHostFederationLifecycle";
import { getInjectedHostBridge } from "../../shell/hostBridge";
import { openExternalUrl } from "../../shell/openExternalUrl";
import { OctantButton } from "../../ui/base/OctantButton";
import { ArrowRight } from "../../ui/icons";
import { EnvironmentTile } from "../EnvironmentGroup";
import type { PersonalMoveControl } from "./usePersonalMove";

export function PersonalMoveControls({
  transfer,
  mode,
}: {
  readonly mode: "chat" | "code" | "work";
  readonly transfer: PersonalMoveControl;
}) {
  const federation = useHostFederationStack();
  const { result, run, busy, uncertain } = transfer;
  const back = (
    <OctantButton
      size="sm"
      variant="ghost"
      disabled={busy}
      onClick={() => void run({ kind: "inspect" })}
    >
      Back
    </OctantButton>
  );
  if (uncertain)
    return (
      <div className="environment-move__review" role="status">
        Octant lost contact. Check the move before shutting down.
        <OctantButton
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void run({ kind: "inspect" })}
        >
          Check move
        </OctantButton>
      </div>
    );
  if (!result) return null;
  if (result.status === "available")
    return result.computers.map(({ memberId, name }) => (
      <OctantButton
        key={memberId}
        className="environment-move__row window-no-drag"
        type="button"
        variant="bare"
        disabled={busy}
        onClick={() => void run({ kind: "preview", destination: memberId })}
      >
        <EnvironmentTile icon={ArrowRight} />
        <span className="environment-move__name">Move to {name}…</span>
      </OctantButton>
    ));
  const link = () => {
    if (
      result.status !== "complete" ||
      !federation?.transports.remoteTransportFor(result.destination)
    )
      return;
    const slot = federation.transports.get(result.destination);
    if (slot?.kind !== "remote" || !slot.origin || String(slot.hostId) !== result.destination)
      return;
    return continuationLink(slot.origin, mode, result.destinationThreadId);
  };
  return (
    <div className="environment-move__review" aria-live="polite" aria-busy={busy}>
      {result.status === "refused" ? (
        <>
          {result.message}
          {back}
        </>
      ) : null}
      {result.status === "preview" ? (
        <>
          <strong>Move to {result.name}?</strong>
          {result.work ? (
            <span>
              {result.work.project.name} · Work · Strict on ·{" "}
              {result.work.source.plan ? "Plan" : "Ask first"}. Files stay here. The next message
              includes up to 12,000 characters of recent history.
            </span>
          ) : null}
          {result.code ? (
            <span>
              {result.code.project.name} · {result.code.checkout.branch} at{" "}
              {result.code.checkout.head.slice(0, 8)}. A new worktree starts there with Strict on
              and {result.code.checkout.plan ? "Plan" : "approval required"}. Files stay here. The
              next message includes up to 12,000 characters of recent history.
            </span>
          ) : null}
          <span>
            {result.turns} {result.turns === 1 ? "turn" : "turns"} · {result.bytes.toLocaleString()}{" "}
            bytes of text
          </span>
          <span>
            {result.providerName} · {result.model}
          </span>
          <span>
            This copy becomes read-only. Sign-ins, memory and tool activity stay here. The new
            session waits for your next message.
          </span>
          <div className="environment-move__actions">
            {back}
            <OctantButton
              size="sm"
              disabled={busy}
              onClick={() =>
                void run({
                  kind: "confirm",
                  destination: result.destination,
                  review: result.review,
                })
              }
            >
              {busy ? "Moving…" : "Move conversation"}
            </OctantButton>
          </div>
        </>
      ) : null}
      {result.status === "pending" ? (
        <>
          <span>Waiting for {result.name}. Keep this computer on until the move is confirmed.</span>
          <div className="environment-move__actions">
            {result.canCancel ? (
              <OctantButton
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => void run({ kind: "cancel" })}
              >
                Cancel move
              </OctantButton>
            ) : null}
            <OctantButton size="sm" disabled={busy} onClick={() => void run({ kind: "retry" })}>
              Retry
            </OctantButton>
          </div>
        </>
      ) : null}
      {result.status === "complete" ? (
        <>
          <span>{transfer.notice}</span>
          {link() === undefined ? null : (
            <OctantButton
              size="sm"
              variant="outline"
              onClick={() => {
                const url = link();
                if (url) openExternalUrl(getInjectedHostBridge(), url);
              }}
            >
              Open there
            </OctantButton>
          )}
        </>
      ) : null}
    </div>
  );
}
