import { describe, expect, it } from "vitest";
import { GATEWAY, GATEWAY_SEEN, model, modelOf, seen } from "./harness.test-support";
import {
  effectiveModelPrice,
  formatUsdPerMillion,
  modelFactsLine,
  priceDraftOf,
  readPriceDraft,
  samePrice,
} from "./modelFacts";

const draft = (input: string, output: string, cachedInput = "") => ({ input, cachedInput, output });

describe("a model's facts in its row", () => {
  it("says the context window and the person's own price, and leaves out what nobody has named", () => {
    expect(modelFactsLine(modelOf(GATEWAY_SEEN, "small-model"))).toBe(
      "32.8K context · $0.60 in, $2.50 out",
    );
    expect(modelFactsLine(modelOf(GATEWAY_SEEN, "big-model"))).toBe("200K context");
    const unnamed = seen(GATEWAY, [model("mystery", "Mystery")]);
    expect(modelFactsLine(modelOf(unnamed, "mystery"))).toBeUndefined();
  });

  it("prices a model Octant knows from its list until the person enters their own", () => {
    const known = seen(GATEWAY, [
      model("gpt-5.6-luna", "GPT-5.6 Luna"),
      model("gpt-5-pro", "GPT-5 Pro", { priceOverride: { input: 1, output: 2 } }),
    ]);
    expect(effectiveModelPrice(modelOf(known, "gpt-5.6-luna"))).toMatchObject({
      input: 0.2,
      output: 1.2,
    });
    expect(effectiveModelPrice(modelOf(known, "gpt-5-pro"))).toEqual({ input: 1, output: 2 });
  });

  it("writes whole dollars bare and finer prices with their cents or more", () => {
    expect([3, 2.5, 0.075, 0].map(formatUsdPerMillion)).toEqual(["$3", "$2.50", "$0.075", "$0"]);
  });
});

describe("the price a person types", () => {
  it("reads a point or a comma as the decimal sign, and a dollar sign as nothing", () => {
    const price = { kind: "price", price: { input: 0.25, output: 1.5 } };
    expect(readPriceDraft(draft("0.25", "1.5"))).toEqual(price);
    expect(readPriceDraft(draft("0,25", "1,50"))).toEqual(price);
    expect(readPriceDraft(draft("$0.25", " $ 1.5 "))).toEqual(price);
    expect(readPriceDraft(draft("0.25", "1.5", "0,025"))).toEqual({
      kind: "price",
      price: { input: 0.25, output: 1.5, cachedInput: 0.025 },
    });
  });

  it("clears the price when every box is empty", () => {
    expect(readPriceDraft(draft("", " "))).toEqual({ kind: "price", price: undefined });
  });

  it("asks for both the input and the output, also when only the cached input is there", () => {
    for (const half of [draft("3", ""), draft("", "15"), draft("", "", "0.3")]) {
      expect(readPriceDraft(half)).toEqual({ kind: "incomplete" });
    }
  });

  it("names the box it cannot read, and never guesses what `1,000` means", () => {
    expect(readPriceDraft(draft("three", "15"))).toEqual({ kind: "invalid", field: "input" });
    expect(readPriceDraft(draft("3", "1,000"))).toEqual({ kind: "invalid", field: "output" });
    expect(readPriceDraft(draft("3", "15", "-1"))).toEqual({
      kind: "invalid",
      field: "cachedInput",
    });
    expect(readPriceDraft(draft("3", "10001"))).toEqual({ kind: "invalid", field: "output" });
    expect(readPriceDraft(draft(".", "15"))).toEqual({ kind: "invalid", field: "input" });
  });

  it("shows a saved price as it was typed, and knows an equal one", () => {
    const price = { input: 3, output: 15, cachedInput: 0.3 };
    expect(priceDraftOf(price)).toEqual(draft("3", "15", "0.3"));
    expect(priceDraftOf(undefined)).toEqual(draft("", ""));
    expect(samePrice(price, { ...price })).toBe(true);
    expect(samePrice(price, { input: 3, output: 15 })).toBe(false);
    expect(samePrice(undefined, undefined)).toBe(true);
  });
});
