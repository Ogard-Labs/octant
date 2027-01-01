import { describe, expect, it } from "vitest";
import { evidenceIdsNamedIn } from "./checkoutEvidenceReferences";

const id = (last: string) => `c3630000-0000-4000-8000-00000000000${last}`;

describe("the stored Code texts an event names", () => {
  it("finds a reference at any depth, in a list and under the runtime work key", () => {
    const payload = {
      event: {
        prompt: { contentId: id("1"), digest: "a" },
        describedImages: [{ description: { contentId: id("2") } }],
        result: { outcome: { diff: { contentId: id("3") } } },
      },
      work: { evidenceContentId: id("4") },
    };
    expect(evidenceIdsNamedIn(JSON.stringify(payload))).toEqual([
      id("1"),
      id("2"),
      id("3"),
      id("4"),
    ]);
  });

  it("does not take a mention in a longer name or in someone's words for a reference", () => {
    const payload = {
      referenceId: `operation:user:${id("1")}`,
      contentReference: `fork-merge-back-${id("2")}`,
      text: `he wrote {"contentId":"${id("3")}"} in the reply`,
    };
    expect(evidenceIdsNamedIn(JSON.stringify(payload))).toEqual([]);
  });
});
