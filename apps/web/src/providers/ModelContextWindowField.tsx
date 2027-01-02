import type { ProviderModel } from "@octant/contracts";
import {
  effectiveContextWindowOverride,
  resolveModelContextWindow,
} from "@octant/domain/model-context-window";
import { useId, useRef, useState } from "react";
import { contextWindowSourceLabel } from "../context/contextInspectorModel";
import { OctantInput } from "../ui/base/OctantInput";
import { ModelFieldProblem } from "./ModelFieldProblem";
import { useStoredDraft } from "./useStoredDraft";

const windowText = (contextWindow: number | undefined) =>
  contextWindow === undefined ? "" : String(contextWindow);

/**
 * A model's optional context window override. Octant finds the window on its
 * own, so the box starts empty and its placeholder says what was found and
 * where from; a number typed in wins over every automatic source, and clearing
 * it returns to automatic resolution. It is saved when the person leaves the
 * box or presses Enter, never prompted for. A number above the window the
 * model was trained for is saved as that window, which is all its runtime
 * loads, so the box shows the window that takes effect.
 */
export function ModelContextWindowField(props: {
  readonly model: ProviderModel;
  readonly onChange: (contextWindow: number | undefined) => Promise<boolean>;
}) {
  const box = useStoredDraft({
    // A window stored above the trained one (set before the runtime named it)
    // shows as the window that takes effect, so the box never claims more room
    // than the planner, the meter and the request use.
    stored: effectiveContextWindowOverride(props.model),
    draftOf: windowText,
    onSave: props.onChange,
  });
  const [unreadable, setUnreadable] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const problemId = useId();
  const { contextWindowOverride: _override, ...automatic } = props.model;
  const resolved = resolveModelContextWindow(automatic);
  const trained = props.model.trainedContextWindow;
  const placeholder =
    resolved === undefined
      ? `Automatic · ${contextWindowSourceLabel("conservative-fallback")}`
      : `${resolved.contextWindow.toLocaleString("en-US")} · ${contextWindowSourceLabel(resolved.source)}`;

  const commit = () => {
    const digits = box.draft.replaceAll(/[\s,_]/g, "");
    const typed = digits === "" ? undefined : Number(digits);
    if (typed !== undefined && (!Number.isSafeInteger(typed) || typed <= 0)) {
      setUnreadable(true);
      return;
    }
    box.send(
      effectiveContextWindowOverride({
        contextWindowOverride: typed,
        trainedContextWindow: trained,
      }),
    );
  };
  const hasProblem = unreadable || box.refused;

  return (
    <>
      <OctantInput
        aria-describedby={hasProblem ? problemId : undefined}
        aria-invalid={unreadable}
        aria-label={`Context window for ${props.model.displayName}`}
        className="provider-model-visibility__context-window"
        data-text-saved={box.saved}
        inputMode="numeric"
        onBlur={(event) => {
          // Going to Retry is not leaving the box: it sends the value itself.
          if (document.getElementById(problemId)?.contains(event.relatedTarget) !== true) commit();
        }}
        onChange={(event) => {
          box.type(event.currentTarget.value);
          setUnreadable(false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
        }}
        placeholder={placeholder}
        ref={input}
        title={
          trained === undefined
            ? "Context window in tokens. Leave empty to let Octant find it."
            : `Context window in tokens, up to ${trained.toLocaleString("en-US")}, the window this model was trained for. Leave empty to let Octant find it.`
        }
        value={box.draft}
      />
      {unreadable ? (
        <ModelFieldProblem id={problemId}>
          Write a whole number of tokens, such as 200000.
        </ModelFieldProblem>
      ) : box.refused ? (
        <ModelFieldProblem
          id={problemId}
          onRetry={() => {
            input.current?.focus();
            commit();
          }}
        >
          Couldn't save this context window.
        </ModelFieldProblem>
      ) : null}
    </>
  );
}
