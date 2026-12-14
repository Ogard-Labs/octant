import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..");

describe("mobile privacy and delivery wiring", () => {
  it("keeps host repository roots off the screenshot-safe home surface", () => {
    for (const file of ["HomeScreen.tsx", "ThreadsScreen.tsx", "NewThreadContext.tsx"]) {
      const source = readFileSync(resolve(root, "inbox", file), "utf8");
      expect(source).not.toContain("rootCandidate");
      expect(source).not.toContain("projectRoot");
    }
  });

  it("shows the way back from a settle or archive over every thread list that offers them", () => {
    const lists = readdirSync(resolve(root, "inbox")).filter(
      (file) =>
        file.endsWith("Screen.tsx") &&
        /<ThreadList\s/.test(readFileSync(resolve(root, "inbox", file), "utf8")),
    );
    expect(lists).toEqual(
      expect.arrayContaining(["CountedThreadsScreen.tsx", "InboxScreen.tsx", "ThreadsScreen.tsx"]),
    );
    for (const file of lists)
      expect({
        file,
        undo: readFileSync(resolve(root, "inbox", file), "utf8").includes("<ThreadUndo />"),
      }).toEqual({ file, undo: true });
  });

  it("scrubs host project labels and validates Code delivery fields before decode", () => {
    const newThread = readFileSync(resolve(root, "inbox", "NewThreadContext.tsx"), "utf8");
    const threads = readFileSync(resolve(root, "inbox", "ThreadsScreen.tsx"), "utf8");
    const threadRow = readFileSync(resolve(root, "inbox", "ThreadRow.tsx"), "utf8");
    const deliverySheet = readFileSync(
      resolve(root, "inbox", "CodeDeliveryTargetSheet.tsx"),
      "utf8",
    );
    expect(newThread).toContain("formatScreenshotSafeLabel(project.name)");
    expect(threads).toContain("formatScreenshotSafeLabel(entry.name)");
    expect(threadRow).toContain("formatScreenshotSafeLabel(project)");
    expect(threadRow).toContain("formatScreenshotSafeLabel(row.title)");
    expect(deliverySheet).toContain("validateCodeDeliveryTargetFields");
    expect(deliverySheet).toContain('testID="mobile-code-delivery-error"');
  });
});

describe("Home's count tiles", () => {
  it("draws each tile in the ink of the rows it counts, not a colour of its own", () => {
    const home = readFileSync(resolve(root, "inbox", "HomeScreen.tsx"), "utf8");
    const hue = (count: string): string | undefined =>
      new RegExp(`count=\\{counts\\.${count}\\}\\s*hue=\\{([^}]*)\\}`).exec(home)?.[1];
    expect(hue("needsAttention")).toBe('threadRowInk("asking", colors)');
    expect(hue("working")).toBe('threadRowInk("working", colors)');
    expect(hue("toReview")).toBe('threadRowInk("finished", colors)');
  });
});

describe("the phone's one radius scale", () => {
  it("takes every corner from the scale, never a number of its own", () => {
    const written = readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !file.includes(".test."))
      .flatMap((file) =>
        readFileSync(resolve(root, file), "utf8")
          .split("\n")
          .filter((line) => /borderRadius: \d/.test(line))
          .map((line) => `${file}: ${line.trim()}`),
      );
    expect(written).toEqual([]);
  });
});

describe("the phone's one type scale", () => {
  it("takes every text size from the scale, a mark's own letters aside", () => {
    const written = readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !file.includes(".test."))
      .flatMap((file) =>
        readFileSync(resolve(root, file), "utf8")
          .split("\n")
          .filter((line) => /fontSize: \d/.test(line))
          .map((line) => `${file}: ${line.trim()}`),
      );
    // A letter drawn inside a 15-point mark is part of the mark.
    expect(written).toEqual(["ui/TranscriptHandoffDivider.tsx: fontSize: 8,"]);
  });
});

describe("the phone's one typeface", () => {
  it("draws text with the app's own Text and TextInput, which name the typeface on Android", () => {
    const system = [root, resolve(root, "..", "design-system")].flatMap((directory) =>
      readdirSync(directory, { recursive: true, encoding: "utf8" })
        .filter((file) => /\.tsx?$/.test(file) && !file.includes(".test."))
        .filter((file) =>
          [
            ...readFileSync(resolve(directory, file), "utf8").matchAll(
              /import \{([^}]*)\} from "react-native";/g,
            ),
          ].some((found) =>
            (found[1] ?? "").split(",").some((name) => /^(Text|TextInput)\b/.test(name.trim())),
          ),
        ),
    );
    // The one file that wraps the system's own.
    expect(system).toEqual(["ui/Text.tsx"]);
  });
});
