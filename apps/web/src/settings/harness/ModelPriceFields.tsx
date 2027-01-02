import type { ProviderModel } from "@octant/contracts";
import type { ProviderModelPrice } from "@octant/contracts/providers";
import { standardModelPrice } from "@octant/domain/local-usage-pricing";
import { useId, useRef, useState, type FocusEvent } from "react";
import { ModelFieldProblem } from "../../providers/ModelFieldProblem";
import { useStoredDraft } from "../../providers/useStoredDraft";
import { OctantInput } from "../../ui/base/OctantInput";
import {
  formatUsdPerMillion,
  priceDraftOf,
  readPriceDraft,
  type PriceDraft,
  type PriceDraftReading,
} from "./modelFacts";

const FIELDS: ReadonlyArray<{
  readonly key: keyof PriceDraft;
  readonly label: string;
  readonly spoken: string;
}> = [
  { key: "input", label: "Input", spoken: "Input price" },
  { key: "cachedInput", label: "Cached input", spoken: "Cached input price" },
  { key: "output", label: "Output", spoken: "Output price" },
];

function problemOf(reading: PriceDraftReading): string | undefined {
  if (reading.kind === "incomplete") return "Enter both the input and the output price.";
  if (reading.kind === "invalid") return "Write a price as a number up to 10000, such as 0.25.";
  return undefined;
}

/**
 * What a model costs, in US dollars per million tokens, as one setting in three
 * boxes. It is saved when the person leaves the three or presses Enter, so a
 * price half typed is never sent and never prompted for while they are still
 * in it. Empty boxes show what Octant's own list says, which is what an
 * estimate then uses.
 */
export function ModelPriceFields(props: {
  readonly model: ProviderModel;
  /** The endpoint runs on a plan, which bills no request by the token. */
  readonly onPlan: boolean;
  readonly onChange: (price: ProviderModelPrice | undefined) => Promise<boolean>;
}) {
  const boxes = useStoredDraft({
    stored: props.model.priceOverride,
    draftOf: priceDraftOf,
    onSave: props.onChange,
  });
  const { draft } = boxes;
  const [unreadable, setUnreadable] = useState<string>();
  const first = useRef<HTMLInputElement>(null);
  const problemId = useId();
  const noteId = useId();
  const listed = priceDraftOf(standardModelPrice(String(props.model.id)));
  const reading = readPriceDraft(draft);
  const ownPrice = draft.input.trim() !== "" || draft.output.trim() !== "";
  const placeholderOf = (key: keyof PriceDraft) => {
    // A price of the person's own replaces the list whole, so its cached input costs what input does.
    if (ownPrice) return key === "cachedInput" ? "Same as input" : "Not set";
    return listed[key] === "" ? "Not set" : formatUsdPerMillion(Number(listed[key]));
  };

  const commit = () => {
    setUnreadable(problemOf(reading));
    if (reading.kind === "price") boxes.send(reading.price);
  };
  const hasProblem = unreadable !== undefined || boxes.refused;

  return (
    <div
      aria-label={`Price for ${props.model.displayName}`}
      className="model-price"
      onBlur={(event: FocusEvent<HTMLDivElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget)) commit();
      }}
      role="group"
    >
      <div className="model-price__fields">
        {FIELDS.map((field) => (
          <div className="model-field" key={field.key}>
            <span aria-hidden="true" className="model-field__label">
              {field.label}
            </span>
            <OctantInput
              aria-describedby={hasProblem ? `${problemId} ${noteId}` : noteId}
              aria-invalid={
                unreadable !== undefined &&
                (reading.kind === "invalid"
                  ? reading.field === field.key
                  : reading.kind === "incomplete" &&
                    field.key !== "cachedInput" &&
                    draft[field.key].trim() === "")
              }
              aria-label={`${field.spoken} for ${props.model.displayName}`}
              data-text-saved={boxes.saved}
              inputMode="decimal"
              onChange={(event) => {
                boxes.type({ ...draft, [field.key]: event.currentTarget.value });
                setUnreadable(undefined);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") commit();
              }}
              placeholder={placeholderOf(field.key)}
              ref={field.key === "input" ? first : undefined}
              value={draft[field.key]}
            />
          </div>
        ))}
      </div>
      {unreadable !== undefined ? (
        <ModelFieldProblem id={problemId}>{unreadable}</ModelFieldProblem>
      ) : boxes.refused ? (
        <ModelFieldProblem
          id={problemId}
          onRetry={() => {
            first.current?.focus();
            commit();
          }}
        >
          Couldn't save this price.
        </ModelFieldProblem>
      ) : null}
      <p className="model-price__note" id={noteId}>
        US dollars per million tokens, for Octant's cost estimates.{" "}
        {props.onPlan ? "Your plan isn't billed by the token." : "The service bills its own price."}
      </p>
    </div>
  );
}
