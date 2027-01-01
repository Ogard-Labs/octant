import type { ProviderModel } from "@octant/contracts";
import type { ProviderModelPrice } from "@octant/contracts/providers";
import { standardModelPrice } from "@octant/domain/local-usage-pricing";
import { useEffect, useId, useRef, useState, type FocusEvent } from "react";
import { OctantFieldError } from "../../ui/base/OctantField";
import { OctantInput } from "../../ui/base/OctantInput";
import {
  formatUsdPerMillion,
  priceDraftOf,
  readPriceDraft,
  samePrice,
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
  readonly disabled: boolean;
  readonly onChange: (price: ProviderModelPrice | undefined) => Promise<boolean>;
}) {
  const saved = props.model.priceOverride;
  const savedText = JSON.stringify(priceDraftOf(saved));
  const [draft, setDraft] = useState<PriceDraft>(() => priceDraftOf(saved));
  const [problem, setProblem] = useState<string>();
  // Enter and the blur that follows it are one edit, sent once.
  const sent = useRef(saved);
  const problemId = useId();
  const noteId = useId();
  useEffect(() => {
    sent.current = saved;
    setDraft(JSON.parse(savedText) as PriceDraft);
    setProblem(undefined);
    // The price is compared by what it says, so an equal one read again keeps what is typed.
  }, [savedText]);
  const listed = priceDraftOf(standardModelPrice(String(props.model.id)));
  const reading = readPriceDraft(draft);
  const ownPrice = draft.input.trim() !== "" || draft.output.trim() !== "";
  const placeholderOf = (key: keyof PriceDraft) => {
    // A price of the person's own replaces the list whole, so its cached input costs what input does.
    if (ownPrice) return key === "cachedInput" ? "Same as input" : "Not set";
    return listed[key] === "" ? "Not set" : formatUsdPerMillion(Number(listed[key]));
  };

  const commit = () => {
    setProblem(problemOf(reading));
    if (reading.kind !== "price" || samePrice(reading.price, sent.current)) return;
    sent.current = reading.price;
    void props.onChange(reading.price).then((accepted) => {
      if (accepted) return;
      // A refused save leaves the stored price standing, so the boxes show it again.
      sent.current = saved;
      setDraft(priceDraftOf(saved));
    });
  };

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
              aria-describedby={problem === undefined ? noteId : `${problemId} ${noteId}`}
              aria-invalid={
                problem !== undefined &&
                (reading.kind === "invalid"
                  ? reading.field === field.key
                  : reading.kind === "incomplete" &&
                    field.key !== "cachedInput" &&
                    draft[field.key].trim() === "")
              }
              aria-label={`${field.spoken} for ${props.model.displayName}`}
              data-text-saved={reading.kind === "price"}
              disabled={props.disabled}
              inputMode="decimal"
              onChange={(event) => {
                setDraft({ ...draft, [field.key]: event.currentTarget.value });
                setProblem(undefined);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") commit();
              }}
              placeholder={placeholderOf(field.key)}
              value={draft[field.key]}
            />
          </div>
        ))}
      </div>
      {problem === undefined ? null : <OctantFieldError id={problemId}>{problem}</OctantFieldError>}
      <p className="model-price__note" id={noteId}>
        US dollars per million tokens, for Octant's cost estimates. The service bills its own price.
      </p>
    </div>
  );
}
