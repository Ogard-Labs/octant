import type { ContinuationLine } from "@octant/contracts/continue-on-desktop";
import type { CodeCheckoutId, CodeOperationId, CheckoutTurnReviewCapture } from "@octant/contracts";

/** Person-requested navigation only. The host still authorizes every comparison and note. */
export interface CodeReceiptFileRequest {
  readonly checkoutId: CodeCheckoutId;
  readonly path: string;
  readonly receiptOperationId: CodeOperationId;
  readonly turnCapture?: CheckoutTurnReviewCapture;
}

/** A working-tree file has no completed turn to answer or saved capture to read. */
export type CodeReviewPathRequest =
  | CodeReceiptFileRequest
  | {
      readonly checkoutId: CodeCheckoutId;
      readonly path: string;
      readonly line?: ContinuationLine | undefined;
      readonly receiptOperationId?: never;
      readonly turnCapture?: never;
    };

/** A message spans the checkout. A missing binding stays unknown even after a move. */
export interface CodeMessageReviewRequest {
  readonly checkoutId: CodeCheckoutId | undefined;
  readonly sinceOperationId: CodeOperationId;
  readonly receiptOperationId?: never;
  readonly path?: never;
}

export type CodeReviewFileRequest = CodeReviewPathRequest | CodeMessageReviewRequest;
