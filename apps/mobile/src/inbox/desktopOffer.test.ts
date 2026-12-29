import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AlertButton } from "react-native";
import { confirmDesktopOffer, desktopOfferSent } from "./desktopOffer";

const { alert } = vi.hoisted(() => ({
  alert: vi.fn<(title: string, detail: string, buttons: readonly AlertButton[]) => void>(),
}));
vi.mock("react-native", () => ({ Alert: { alert } }));

function choose(name: string) {
  const action = alert.mock.calls.at(-1)?.[2].find((button) => button.text === name);
  expect(action).toBeDefined();
  action?.onPress?.();
}

describe("handing off a location to the paired desktop", () => {
  beforeEach(() => {
    alert.mockClear();
  });
  it("explains the destination and time window before even a location-only offer", () => {
    const send = vi.fn();
    confirmDesktopOffer({ computer: "Studio", currentDraft: () => "", send });
    expect(alert.mock.calls[0]?.[1]).toMatch(/Studio.*one minute/u);
    expect(send).not.toHaveBeenCalled();
    expect(alert.mock.calls[0]?.[2].map((button) => button.text)).toEqual(["Cancel", "Send offer"]);
    choose("Send offer");
    expect(send).toHaveBeenCalledWith();
  });
  it("requires another explicit choice after expiry and never silently includes a previous draft", () => {
    let draft = "First draft";
    const send = vi.fn();
    const confirm = () =>
      confirmDesktopOffer({ computer: "Studio", currentDraft: () => draft, send });
    confirm();
    choose("Include draft");
    expect(send).toHaveBeenCalledWith("First draft");
    desktopOfferSent("Studio", true, confirm);
    expect(alert.mock.calls.at(-1)?.[1]).toMatch(/Open with draft.*Studio.*one minute/u);
    draft = "Updated draft";
    choose("Offer again");
    expect(send).toHaveBeenCalledTimes(1);
    choose("Location only");
    expect(send).toHaveBeenLastCalledWith();
    expect(draft).toBe("Updated draft");
  });
});
