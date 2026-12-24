import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { composerAfterRewind, RewindDialog } from "./RewindDialog";

describe("composerAfterRewind", () => {
  it("returns the rewound message and keeps a draft the person was already writing below it", () => {
    expect(composerAfterRewind("rewrite the parser", "")).toBe("rewrite the parser");
    expect(composerAfterRewind("rewrite the parser", "  ")).toBe("rewrite the parser");
    expect(composerAfterRewind("rewrite the parser", "and add tests")).toBe(
      "rewrite the parser\n\nand add tests",
    );
  });
});

it("promises the message back only where the person wrote it", () => {
  const dialog = (returnsMessage: boolean) => (
    <RewindDialog
      busy={false}
      files={{ kind: "unchanged" }}
      onClose={() => undefined}
      onRewind={() => undefined}
      open
      removedTurns={1}
      returnsMessage={returnsMessage}
    />
  );
  const { rerender } = render(dialog(true));
  expect(screen.getByText(/your message comes back to the composer/)).toBeVisible();
  rerender(dialog(false));
  expect(screen.getByText(/They stop reaching the model\.$/)).toBeVisible();
});
