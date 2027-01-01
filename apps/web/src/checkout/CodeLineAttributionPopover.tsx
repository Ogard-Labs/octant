import "../styles/code-line-attribution.css";
import { useContext, useEffect, useState } from "react";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type {
  CodeLineAttributionQuery,
  CodeLineAttributionResult,
} from "@octant/contracts/code-operations";
import type { ThreadId } from "@octant/contracts/thread-id";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantPopover } from "../ui/base/OctantPopover";
import { History } from "../ui/icons";
import { useHostProviderAccounts } from "../providers/hostProviderAccounts";
import { handoffEndpointLabel } from "../transcript/TranscriptHandoff";
import { CheckoutTurnAttributionRevealContext } from "./checkoutTurnAttributionReveal";

import type { MonacoHoveredLine } from "./MonacoEditorAdapter";
import { attributionTime, lineOriginLabel, LINE_ATTRIBUTION_ACTION } from "./lineAttributionAction";

export type EditorLineAttributionRequest =
  | { readonly kind: "read"; readonly query: CodeLineAttributionQuery }
  | { readonly kind: "unavailable"; readonly message: string };

export function CodeLineAttributionPopover(props: {
  readonly client: NonNullable<CheckoutThreadClient["readLineAttribution"]>;
  readonly threadId: ThreadId;
  readonly hoveredLine: MonacoHoveredLine | undefined;
  readonly top: number;
  readonly request: EditorLineAttributionRequest | undefined;
  readonly onAsk: (startLine: number, endLine: number, top: number) => void;
  readonly onClose: () => void;
}) {
  const presentation = useContext(CheckoutTurnAttributionRevealContext);
  const accounts = useHostProviderAccounts();
  const [answer, setAnswer] = useState<{
    readonly request: EditorLineAttributionRequest;
    readonly result: CodeLineAttributionResult;
  }>();
  const { client, request } = props;
  useEffect(() => {
    if (request?.kind !== "read") return;
    const abort = new AbortController();
    void client(request.query, abort.signal)
      .catch((): CodeLineAttributionResult => ({
        status: "unavailable",
        message: "Line attribution could not be read.",
      }))
      .then((result) => {
        if (!abort.signal.aborted) setAnswer({ request, result });
      });
    return () => abort.abort();
  }, [client, request]);

  const result =
    request?.kind === "unavailable"
      ? { status: "unavailable" as const, message: request.message }
      : request !== undefined && answer?.request === request
        ? answer.result
        : undefined;
  const open = request !== undefined;
  return (
    <div
      className="code-line-attribution-action"
      data-visible={open || props.hoveredLine !== undefined}
      style={{ top: open ? props.top : props.hoveredLine?.top }}
    >
      <OctantPopover
        align="end"
        className="code-line-attribution-popover"
        open={open}
        onOpenChange={(next) => {
          if (!next) props.onClose();
          else if (props.hoveredLine !== undefined)
            props.onAsk(props.hoveredLine.line, props.hoveredLine.line, props.hoveredLine.top);
        }}
        sideOffset={6}
        title={LINE_ATTRIBUTION_ACTION}
        trigger={<History size={16} aria-hidden="true" />}
        triggerLabel={LINE_ATTRIBUTION_ACTION}
        triggerVariant="ghost-icon"
      >
        {result === undefined ? (
          <p role="status">Reading recorded line changes…</p>
        ) : result.status === "unavailable" ? (
          <p role="status">{result.message}</p>
        ) : (
          <>
            {result.unavailableBefore === undefined ? null : (
              <p>
                History unavailable before {attributionTime(result.unavailableBefore.at)}. Older
                captures can be removed by Git cleanup.
              </p>
            )}
            {result.ranges.length === 0 ? (
              <p>No recorded text on these lines.</p>
            ) : (
              <ol>
                {result.ranges.map(({ startLine, endLine, origin }) => {
                  const turn =
                    origin.kind === "turn"
                      ? result.turns.find((item) => item.operationId === origin.operationId)
                      : undefined;
                  return (
                    <li key={startLine}>
                      <span>
                        {startLine === endLine
                          ? `Line ${startLine}`
                          : `Lines ${startLine}–${endLine}`}
                      </span>
                      {turn === undefined ? (
                        <p>{lineOriginLabel(origin)}</p>
                      ) : (
                        <>
                          <p>
                            {attributionTime(turn.at)} ·{" "}
                            {handoffEndpointLabel(presentation?.providers ?? [], accounts, turn)}
                          </p>
                          {turn.promptExcerpt === "" ? null : <p>{turn.promptExcerpt}</p>}
                          {presentation === undefined ? null : (
                            <OctantButton
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                props.onClose();
                                presentation.reveal(props.threadId, turn.operationId);
                              }}
                            >
                              Show in thread
                            </OctantButton>
                          )}
                        </>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </>
        )}
      </OctantPopover>
    </div>
  );
}
