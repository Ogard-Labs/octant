import { describe, expect, it, vi } from "vitest";
import { holdsControls, messageAccessibility, spokenMessage } from "./messageSpeech";

describe("a message as a screen reader hears it", () => {
  it("reads a reply's words without its markup", () => {
    expect(
      spokenMessage(
        [
          "## Ready for review",
          "",
          "- **Mock** workspace is `isolated`",
          "> See [the guide](https://example.com/guide) and ![a chart](chart.png)",
          "```ts",
          "const x = 1;",
          "```",
        ].join("\n"),
      ),
    ).toBe(
      [
        "Ready for review",
        "",
        "Mock workspace is isolated",
        "See the guide and a chart",
        "const x = 1;",
      ].join("\n"),
    );
  });

  it("keeps quotes and plain sentences as they are", () => {
    const reply = 'This is a sample reply to "Native iOS sample reply". 2 * 3 is 6.';
    expect(spokenMessage(reply)).toBe(reply);
  });
});

describe("a message a screen reader may hear as one", () => {
  it("is one only while it holds nothing the reader would act on inside it", () => {
    expect(holdsControls("Plain words, a list and **bold**.")).toBe(false);
    // A code block has its own Copy code button, and a link opens.
    expect(holdsControls("Run:\n```sh\nbun test\n```")).toBe(true);
    expect(holdsControls("See [the guide](https://example.com).")).toBe(true);
    expect(holdsControls("See https://example.com for more.")).toBe(true);
  });
});

describe("a message's actions for a screen reader", () => {
  it("offers every action by name and runs the one chosen", () => {
    const copy = vi.fn();
    const fork = vi.fn();
    const rewind = vi.fn();
    const props = messageAccessibility("Hello", [
      { id: "copy", label: "Copy", icon: "copy-outline", onPress: copy },
      { id: "fork", label: "Fork from here", icon: "git-branch-outline", onPress: fork },
      { id: "rewind", label: "Rewind to here", icon: "arrow-undo-outline", onPress: rewind },
    ]);
    expect(props.accessible).toBe(true);
    expect(props.accessibilityLabel).toBe("Hello");
    expect(props.accessibilityActions).toEqual([
      { name: "copy", label: "Copy" },
      { name: "fork", label: "Fork from here" },
      { name: "rewind", label: "Rewind to here" },
    ]);
    props.onAccessibilityAction({ nativeEvent: { actionName: "rewind" } });
    expect(rewind).toHaveBeenCalledTimes(1);
    expect(copy).not.toHaveBeenCalled();
    expect(fork).not.toHaveBeenCalled();
  });
});
