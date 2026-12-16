import { createContext, lazy, Suspense, useContext, useEffect, useRef, useState } from "react";
import type { ConversationInputPolicy } from "@octant/contracts/conversation-inputs";
import type { ModelPickerSelection, PickerGroup } from "@octant/domain";
import type { RemoteAccessAdministrationBridge } from "../shell/hostBridge";
import { providerModelLabel } from "../providers/providerModelLabel";
import { OctantButton } from "../ui/base/OctantButton";
import { PhoneContinuationContext } from "./PhoneContinuation";

const ContinueElsewhereDialog = lazy(() => import("./ContinueElsewhereDialog"));

export const ContinuityScreenContext = createContext<{
  readonly hostLabel?: string;
  readonly screenLabel?: string;
  readonly origin?: string;
  readonly bridge?: Pick<
    RemoteAccessAdministrationBridge,
    "getPrivateListenerStatus" | "getRemoteDeviceInventory"
  >;
}>({});

export interface ContinueElsewhereProps {
  readonly mode: "chat" | "work" | "code";
  readonly threadId: string;
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly selected: Pick<ModelPickerSelection, "providerInstanceId" | "modelId">;
  readonly disabled?: boolean;
  readonly policy: ConversationInputPolicy;
  readonly onPolicyChange: (policy: ConversationInputPolicy) => void;
  readonly onProviderChange: (selection: ModelPickerSelection) => void | Promise<void>;
}

export function ContinueElsewhere(props: ContinueElsewhereProps) {
  const continueOnPhone = useContext(PhoneContinuationContext);
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState<string>();
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setOpen(false);
    setSource(undefined);
  }, [props.mode, props.threadId]);
  return (
    <>
      <OctantButton
        ref={opener}
        variant="ghost"
        size="sm"
        disabled={props.disabled}
        onClick={() => {
          setSource(providerModelLabel(props.groups, props.selected));
          setOpen(true);
        }}
      >
        <span>Continue elsewhere</span>
        {props.policy === "text-only" ? (
          <span className="thread-info__value">Text only</span>
        ) : null}
      </OctantButton>
      {continueOnPhone && (
        <OctantButton
          variant="ghost"
          size="sm"
          onClick={() => continueOnPhone({ mode: props.mode, threadId: props.threadId })}
        >
          Continue on phone…
        </OctantButton>
      )}
      {source !== undefined && (
        <Suspense fallback={null}>
          <ContinueElsewhereDialog
            {...props}
            source={source}
            opener={opener}
            open={open}
            onClose={() => setOpen(false)}
          />
        </Suspense>
      )}
    </>
  );
}
