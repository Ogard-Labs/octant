import type { CheckoutThreadFailure } from "@octant/contracts";

/**
 * One record of a Code operation, as a host caller that owns the operation
 * reads it back by operation id alone. Each comes from one journaled event of
 * the operation, so a caller can tell a start that never ran from one that
 * did, and a person's Stop from the host's own interrupt.
 */
export type CodeOperationObservedRecord =
  | {
      readonly kind: "started";
      readonly at: string;
      readonly threadId: string;
      readonly sessionId: string;
      readonly promptDigest: string;
    }
  /** A person's Stop of the operation; the host's own interrupt writes none. */
  | { readonly kind: "stop-requested"; readonly at: string }
  /** An `operation-result` that carries the provider turn's state. */
  | {
      readonly kind: "result";
      readonly at: string;
      readonly threadId: string;
      readonly state: "running" | "waiting" | "completed" | "interrupted" | "failed";
      readonly failure?: CheckoutThreadFailure;
    }
  /** An `operation-failed` result: the start was refused before it ran. */
  | {
      readonly kind: "result";
      readonly at: string;
      readonly threadId: string;
      readonly state: "refused";
      readonly failure: CheckoutThreadFailure;
    }
  /** A later change of the provider turn's state. */
  | {
      readonly kind: "state";
      readonly at: string;
      readonly threadId: string;
      readonly state: "waiting" | "completed" | "interrupted" | "failed";
      readonly failure?: CheckoutThreadFailure;
    };

/**
 * What one read of an operation found, its records in journal order. An
 * empty `records` means nothing was journaled for the id. `openAsks` are the
 * questions and approvals the operation's turn still waits on.
 */
export type CodeOperationObservation =
  | { readonly status: "read-failed" }
  | {
      readonly status: "read";
      readonly records: ReadonlyArray<CodeOperationObservedRecord>;
      readonly openAsks: ReadonlyArray<{
        readonly ask: "question" | "approval";
        readonly requestId: string;
      }>;
    };

/**
 * How settling one operation a host restart cut off went. `settled`: its
 * cut-off is now recorded. `ended`: it had already ended. `unlaunched`: it
 * never recorded running, so it never reached its provider. `live`: this
 * process runs or prepares it. A failed read or append is reported, never
 * read as settled.
 */
export type CodeCutOffOperationSettlement =
  | { readonly status: "settled" }
  | { readonly status: "ended" }
  | { readonly status: "unlaunched" }
  | { readonly status: "live" }
  | { readonly status: "read-failed" }
  | { readonly status: "append-failed" };

/**
 * Whether a host caller other than Code owns an operation. `owned`: only that
 * owner settles or continues it. `released`: the owner gave it back to Code's
 * own recovery. A local union, so Code never imports the owner's types.
 */
export type CodeOperationOwnership = "owned" | "released" | "not-owned";
