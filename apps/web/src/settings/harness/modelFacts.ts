import type { ProviderModel } from "@octant/contracts";
import {
  MAX_MODEL_PRICE_USD_PER_MILLION,
  type ProviderModelPrice,
} from "@octant/contracts/providers";
import { standardModelPrice } from "@octant/domain/local-usage-pricing";
import { resolveModelContextWindow } from "@octant/domain/model-context-window";
import { compactTokenCount } from "@octant/domain/usage-history-presentation";

/** `$3`, `$2.50`, `$0.075`: whole dollars bare, anything finer with its cents or more. */
export function formatUsdPerMillion(value: number): string {
  return `$${value.toLocaleString("en-US", {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 6,
  })}`;
}

/** What an estimate would price this model at: the person's own price, else Octant's list. */
export function effectiveModelPrice(
  model: Pick<ProviderModel, "id" | "priceOverride">,
): ProviderModelPrice | undefined {
  return model.priceOverride ?? standardModelPrice(String(model.id));
}

/** `200K context · $3 in, $15 out`, leaving out what nobody has named. */
export function modelFactsLine(model: ProviderModel): string | undefined {
  const window = resolveModelContextWindow(model);
  const price = effectiveModelPrice(model);
  const facts = [
    window === undefined ? undefined : `${compactTokenCount(window.contextWindow)} context`,
    price === undefined
      ? undefined
      : `${formatUsdPerMillion(price.input)} in, ${formatUsdPerMillion(price.output)} out`,
  ].filter((fact) => fact !== undefined);
  return facts.length === 0 ? undefined : facts.join(" · ");
}

/** The three price boxes as they are typed. */
export interface PriceDraft {
  readonly input: string;
  readonly cachedInput: string;
  readonly output: string;
}

export type PriceDraftReading =
  /** Ready to save; no price at all clears what the person had entered. */
  | { readonly kind: "price"; readonly price: ProviderModelPrice | undefined }
  /** A price needs what goes in and what comes out. */
  | { readonly kind: "incomplete" }
  | { readonly kind: "invalid"; readonly field: keyof PriceDraft };

export function priceDraftOf(price: ProviderModelPrice | undefined): PriceDraft {
  const text = (value: number | undefined) => (value === undefined ? "" : String(value));
  return {
    input: text(price?.input),
    cachedInput: text(price?.cachedInput),
    output: text(price?.output),
  };
}

/**
 * One box as a number. A comma is a decimal comma, except before exactly three
 * digits: `1,000` may mean one or a thousand, and a price is not guessed.
 */
function readPrice(text: string): number | undefined | "invalid" {
  const trimmed = text.trim().replace(/^\$\s*/, "");
  if (trimmed === "") return undefined;
  if (!/^\d*[.,]?\d*$/.test(trimmed) || !/\d/.test(trimmed)) return "invalid";
  if (/^[1-9]\d{0,2},\d{3}$/.test(trimmed)) return "invalid";
  const value = Number(trimmed.replace(",", "."));
  return value <= MAX_MODEL_PRICE_USD_PER_MILLION ? value : "invalid";
}

export function readPriceDraft(draft: PriceDraft): PriceDraftReading {
  const input = readPrice(draft.input);
  const cachedInput = readPrice(draft.cachedInput);
  const output = readPrice(draft.output);
  if (input === "invalid") return { kind: "invalid", field: "input" };
  if (cachedInput === "invalid") return { kind: "invalid", field: "cachedInput" };
  if (output === "invalid") return { kind: "invalid", field: "output" };
  if (input === undefined && cachedInput === undefined && output === undefined) {
    return { kind: "price", price: undefined };
  }
  if (input === undefined || output === undefined) return { kind: "incomplete" };
  return {
    kind: "price",
    price: { input, output, ...(cachedInput === undefined ? {} : { cachedInput }) },
  };
}

export function samePrice(
  left: ProviderModelPrice | undefined,
  right: ProviderModelPrice | undefined,
): boolean {
  return (
    left?.input === right?.input &&
    left?.output === right?.output &&
    left?.cachedInput === right?.cachedInput
  );
}
