import type { ContinuationLine } from "@octant/contracts/continue-on-desktop";
import type { CodeCheckoutId, CodeOperationId, CodeTurnReviewCapture } from "@octant/contracts";

/** Person-requested navigation only. The host still authorizes every comparison and note. */
export interface CodeReceiptFileRequest {
  readonly checkoutId: CodeCheckoutId;
  readonly path: string;
  readonly receiptOperationId: CodeOperationId;
  readonly turnCapture?: CodeTurnReviewCapture;
}

/** A working-tree file has no completed turn to answer or saved capture to read. */
export type CodeReviewFileRequest =
  | CodeReceiptFileRequest
  | {
      readonly checkoutId: CodeCheckoutId;
      readonly path: string;
      readonly line?: ContinuationLine | undefined;
      readonly receiptOperationId?: never;
      readonly turnCapture?: never;
    };
