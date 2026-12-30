import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { BrowserPairingSection } from "./BrowserPairingSection";

describe("BrowserPairingSection", () => {
  it("opens the chosen computer's own pairing page, and only at a private address", async () => {
    const user = userEvent.setup();
    render(<BrowserPairingSection />);
    const input = screen.getByRole("textbox", { name: "Computer address" });
    for (const address of [
      "http://192.168.0.10",
      "https://example.org",
      "https://studio.test.ts.net/#pairing",
    ]) {
      await user.type(input, address);
      expect(screen.queryByRole("link", { name: "Open pairing page" })).toBeNull();
      await user.clear(input);
    }
    await user.type(input, "https://studio.test.ts.net/");
    const open = screen.getByRole("link", { name: "Open pairing page" });
    expect(open).toHaveAttribute("href", "https://studio.test.ts.net");
    expect(open).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("marks an address it cannot use, once the person has finished typing it", async () => {
    const user = userEvent.setup();
    render(<BrowserPairingSection />);
    const input = screen.getByRole("textbox", { name: "Computer address" });
    await user.type(input, "hello");
    expect(input).not.toHaveAttribute("aria-invalid");
    await user.keyboard("{Enter}");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(
      "Use a private HTTPS address without a path, pairing link or code.",
    );
  });
});
