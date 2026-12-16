import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import {
  HIDE_ACCOUNT_IDENTITIES_STORAGE_KEY,
  readHideAccountIdentities,
  writeHideAccountIdentities,
} from "../privacy/hideAccountIdentities";
import { HideAccountIdentitiesSettings } from "./HideAccountIdentitiesSettings";

describe("HideAccountIdentitiesSettings", () => {
  afterEach(() => writeHideAccountIdentities(false));

  it("is off by default and keeps the choice", async () => {
    const user = userEvent.setup();
    render(<HideAccountIdentitiesSettings focused={false} />);
    const control = screen.getByRole("switch", { name: "Hide account emails and usernames" });
    expect(control).toHaveAttribute("aria-checked", "false");
    expect(readHideAccountIdentities()).toBe(false);

    await user.click(control);
    expect(control).toHaveAttribute("aria-checked", "true");
    expect(readHideAccountIdentities()).toBe(true);
    expect(localStorage.getItem(HIDE_ACCOUNT_IDENTITIES_STORAGE_KEY)).toBe("on");

    await user.click(control);
    expect(control).toHaveAttribute("aria-checked", "false");
    expect(readHideAccountIdentities()).toBe(false);
  });
});
