import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type {
  CodeCheckoutId,
  CodeOperationId,
  CodeOperationResult,
  CodeTerminalId,
  ThreadId,
  ProviderExecutionPolicy,
} from "@octant/contracts";
import { useEffect, useState } from "react";
import { CodeTerminalPane } from "../checkout/CodeTerminalPane";
import { composerModeMenu, useHasComposerModeMenu } from "../checkout/composerModeMenu";

type TerminalResult = Extract<CodeOperationResult, { readonly kind: "terminal-state" }>;

export interface ZenTerminalCardProps {
  readonly client: Pick<
    CheckoutThreadClient,
    | "executeOperation"
    | "inspectTerminal"
    | "operationContent"
    | "subscribeOperation"
    | "watchTerminal"
  >;
  readonly createOperationId: () => CodeOperationId;
  /**
   * The thread the shell belongs to. Every keystroke this card sends is
   * authorized against this pair by the server, exactly as it is from the
   * workspace tab; the card holds the pair only so it can name it.
   */
  readonly scope: { readonly checkoutId: CodeCheckoutId; readonly threadId: ThreadId };
  readonly terminalId: CodeTerminalId;
  /** The thread's own posture. A pinned shell never reads as more permissive. */
  readonly executionPolicy: ProviderExecutionPolicy;
  /**
   * Whether this card holds one of the space's live slots. A card that has been
   * minimized, panned away from, or pushed past the budget stops following its
   * shell and picks it back up where it is when the slot comes back.
   */
  readonly live: boolean;
}

/**
 * A pinned window onto a terminal a checkout thread already owns.
 *
 * The card binds by naming the shell and asking the server to hand back its
 * current state; it never starts one, and it never restarts one. Starting a
 * shell is something the checkout thread does, and a card that could do it would be
 * reaching past what it was pinned to.
 */
export function ZenTerminalCard(props: ZenTerminalCardProps) {
  const [terminal, setTerminal] = useState<TerminalResult>();
  const [failure, setFailure] = useState<string>();
  // The window builds `scope` as a fresh object on every render. Keying the
  // attach on that object re-attached on each render, and every attach is a
  // new operation in the thread's journal: one pinned card wrote 19,026 of
  // them in three hours, and opening the thread then replayed them all.
  const { checkoutId, threadId } = props.scope;
  const hasComposerModeMenu = useHasComposerModeMenu(String(threadId));

  useEffect(() => {
    if (!props.live) return;
    let active = true;
    const scope = { checkoutId, threadId };
    void (async () => {
      try {
        const inspection = await props.client.inspectTerminal({
          terminalId: props.terminalId,
          ...scope,
        });
        if (!active) return;
        if (String(inspection.terminalId) !== String(props.terminalId)) {
          setFailure("This terminal answered for a different process.");
          return;
        }
        const result = await props.client.executeOperation({
          kind: "attach-terminal",
          operationId: props.createOperationId(),
          terminalId: props.terminalId,
          ...scope,
        });
        if (!active) return;
        if (result.kind !== "terminal-state" || result.state === "unavailable") {
          setFailure("This terminal is no longer running.");
          return;
        }
        setTerminal(result);
        setFailure(undefined);
      } catch {
        if (active) setFailure("This terminal is unavailable.");
      }
    })();
    return () => void (active = false);
  }, [checkoutId, props.client, props.createOperationId, props.live, props.terminalId, threadId]);

  if (failure !== undefined) {
    return (
      <p className="zen-terminal-card__notice" role="status">
        {failure}
      </p>
    );
  }
  if (!props.live) {
    return (
      <p className="zen-terminal-card__notice" role="status">
        Paused while this card is out of view. It picks the shell back up when you return to it.
      </p>
    );
  }
  if (terminal === undefined) {
    return (
      <p className="zen-terminal-card__notice" role="status">
        Opening this terminal…
      </p>
    );
  }
  return (
    <CodeTerminalPane
      client={props.client}
      createOperationId={props.createOperationId}
      executionPolicy={props.executionPolicy}
      {...(hasComposerModeMenu
        ? { onOpenModeMenu: () => void composerModeMenu.open(String(threadId)) }
        : {})}
      result={terminal}
      scope={props.scope}
    />
  );
}
