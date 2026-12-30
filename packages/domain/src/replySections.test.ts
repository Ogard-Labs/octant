import { describe, expect, it } from "vitest";
import { replySections } from "./replySections";

const bytes = (text: string) => new TextEncoder().encode(text).byteLength;
const step = (id: string, before?: string) => ({
  id,
  ...(before === undefined ? {} : { replyBytes: bytes(before) }),
});
const read = (reply: string, steps: ReadonlyArray<ReturnType<typeof step>>) =>
  replySections(reply, steps).map((section) => [
    section.steps.map(({ id }) => id),
    section.text.trim(),
  ]);

describe("replySections", () => {
  it("keeps text and calls in the order they came", () => {
    const first = "I will look — først.";
    const second = `${first}\n\nFound it 🙂.`;
    expect(
      read(`${second}\n\nDone.`, [
        step("a", ""),
        step("b", first),
        step("c", first),
        step("d", second),
      ]),
    ).toEqual([
      [["a"], first],
      [["b", "c"], "Found it 🙂."],
      [["d"], "Done."],
    ]);
  });

  it("ends on calls the turn wrote nothing after", () => {
    expect(read("Looking.", [step("a", "Looking.")])).toEqual([
      [[], "Looking."],
      [["a"], ""],
    ]);
  });

  it("draws steps with no recorded place above the reply", () => {
    expect(read("One.\n\nTwo.", [step("a"), step("b")])).toEqual([[["a", "b"], "One.\n\nTwo."]]);
  });

  it("joins calls with only blank lines between them", () => {
    expect(read("One.\n\n\n\nTwo.", [step("a", "One."), step("b", "One.\n\n")])).toEqual([
      [[], "One."],
      [["a", "b"], "Two."],
    ]);
  });

  it("never parts a line or a fenced block", () => {
    expect(read("Half a line.\n\nNext.", [step("a", "Half")])).toEqual([
      [[], "Half a line."],
      [["a"], "Next."],
    ]);
    const fence = "```ts\nconst a = 1;\n\nconst b = 2;\n```";
    expect(read(`${fence}\nAfter.`, [step("a", "```ts\nconst a = 1;\n")])).toEqual([
      [[], fence],
      [["a"], "After."],
    ]);
  });
});
