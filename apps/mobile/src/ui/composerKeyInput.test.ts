import { describe, expect, it } from "vitest";
import { classifyComposerKeyPress } from "./composerKeyInput";

describe("composer hardware keyboard Return and Shift-Return handling", () => {
  it("sends on plain hardware Return when the draft can be sent", () => {
    expect(
      classifyComposerKeyPress({
        key: "Enter",
        canSend: true,
        hardwareKeyboard: true,
      }),
    ).toBe("send");
  });

  it("inserts a newline on Shift-Return instead of sending", () => {
    expect(
      classifyComposerKeyPress({
        key: "Enter",
        shiftKey: true,
        canSend: true,
        hardwareKeyboard: true,
      }),
    ).toBe("newline");
  });

  it("does not send an empty or disabled draft on hardware Return", () => {
    expect(
      classifyComposerKeyPress({
        key: "Enter",
        canSend: false,
        hardwareKeyboard: true,
      }),
    ).toBe("ignore");
  });

  it("keeps software keyboard Return as a newline on phones", () => {
    expect(
      classifyComposerKeyPress({
        key: "Enter",
        canSend: true,
        hardwareKeyboard: false,
      }),
    ).toBe("newline");
  });

  it("allows Command-Return to send when a draft is ready", () => {
    expect(
      classifyComposerKeyPress({
        key: "Enter",
        metaKey: true,
        canSend: true,
        hardwareKeyboard: false,
      }),
    ).toBe("send");
  });
});
