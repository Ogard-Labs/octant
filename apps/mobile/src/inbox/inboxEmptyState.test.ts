import { describe, expect, it } from "vitest";
import { inboxEmptyState } from "./inboxEmptyState";

describe("Inbox first-run state", () => {
  it("asks for a computer when the phone has none", () => {
    expect(inboxEmptyState({ hosts: [], hostsLoaded: true })?.title).toBe(
      "Bring your computers here",
    );
  });

  it("shows the normal Inbox once a computer is paired", () => {
    expect(inboxEmptyState({ hosts: [{}], hostsLoaded: true })).toBeUndefined();
  });

  it("waits for the saved hosts before showing the first-run card", () => {
    expect(inboxEmptyState({ hosts: [], hostsLoaded: false })).toBeUndefined();
  });
});
