import { createContext } from "react";
import type { CodeThreadId } from "@octant/contracts/code";
import type { CodeOperationId } from "@octant/contracts/code-operations";

import type { PickerGroup } from "@octant/domain";

export const CodeTurnAttributionRevealContext = createContext<
  | {
      readonly providers: ReadonlyArray<PickerGroup>;
      readonly reveal: (threadId: CodeThreadId, operationId: CodeOperationId) => void;
    }
  | undefined
>(undefined);
