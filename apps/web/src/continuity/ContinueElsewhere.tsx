import type { ThreadRoute } from "@octant/contracts/thread-route";
import { lazy, Suspense, useContext, useEffect, useId, useRef, useState } from "react";
import type { ConversationInputPolicy } from "@octant/contracts/conversation-inputs";
import type { ModelPickerSelection, PickerGroup } from "@octant/domain";
import { providerModelLabel } from "../providers/providerModelLabel";
import { OctantButton } from "../ui/base/OctantButton";
import { ChevronRight } from "../ui/icons";
import { PhoneContinuationContext } from "./PhoneContinuation";

const ContinueElsewhereDialog = lazy(() => import("./ContinueElsewhereDialog"));

export interface ContinueElsewhereProps {
  readonly mode: ThreadRoute;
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
  const id = useId();
  useEffect(() => {
    setOpen(false);
    setSource(undefined);
  }, [props.mode, props.threadId]);
  return (
    <>
      <OctantButton
        ref={opener}
        aria-describedby={`${id}-help`}
        aria-labelledby={`${id}-name ${id}-value`}
        variant="ghost"
        size="sm"
        disabled={props.disabled}
        onClick={() => {
          setSource(providerModelLabel(props.groups, props.selected));
          setOpen(true);
        }}
      >
        <span className="thread-info__words">
          <span id={`${id}-name`}>Continue elsewhere</span>
          <span className="oct-menu-detail" id={`${id}-help`}>
            Use another provider or another screen.
          </span>
        </span>
        {props.policy === "text-only" ? (
          <span className="thread-info__value" id={`${id}-value`}>
            Text only
          </span>
        ) : null}
        <ChevronRight aria-hidden="true" size={16} />
      </OctantButton>
      {continueOnPhone && (
        <OctantButton
          variant="ghost"
          size="sm"
          onClick={() => continueOnPhone({ mode: props.mode, threadId: props.threadId })}
        >
          <span>Continue on phone…</span>
          <ChevronRight aria-hidden="true" size={16} />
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
