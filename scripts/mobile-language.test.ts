import { describe, expect, it } from "vitest";
import { phrasesIn } from "./mobile-language";

describe("mobile language inventory", () => {
  it("reads TypeScript, JSX, word senses, escapes and nested shared messages", () => {
    const source = [
      'const title: string = t("Two\\nlines");',
      'const action = tSense("Open", "action");',
      'const row = <Text>{t`On ${host}: ${t("Ready")}`}</Text>;',
      "const message = say`Next: ${count}`;",
      "const short = t(`Brief`);",
    ].join("\n");
    expect(phrasesIn(source, "sample.tsx")).toEqual([
      "Two\nlines",
      "Open (action)",
      "On {0}: {1}",
      "Ready",
      "Next: {0}",
      "Brief",
    ]);
  });

  it("ignores comments, dynamic labels and non-translation calls", () => {
    expect(
      phrasesIn(
        [
          '// t("Comment")',
          't(label); tSense("Open", sense); item.t("Other"); other`Tag`;',
          'say`One`; t("Keep");',
        ].join("\n"),
        "sample.ts",
      ),
    ).toEqual(["One", "Keep"]);
  });
});
