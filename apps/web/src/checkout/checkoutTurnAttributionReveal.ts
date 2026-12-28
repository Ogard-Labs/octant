import { createContext } from "react";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { CodeOperationId } from "@octant/contracts/code-operations";

import type { PickerGroup } from "@octant/domain";

export const CheckoutTurnAttributionRevealContext = createContext<
  | {
      readonly providers: ReadonlyArray<PickerGroup>;
      readonly reveal: (threadId: ThreadId, operationId: CodeOperationId) => void;
    }
  | undefined
>(undefined);
