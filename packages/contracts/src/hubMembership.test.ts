import { describe, expect, it } from "vitest";
import { decodeHubMembershipChangedPayload } from "./hubMembership";

const id = "11111111-1111-4111-8111-111111111111";

describe("hub membership wire contracts", () => {
  it("journals a change with the principal that petitioned and refuses an unknown change", () => {
    expect(
      decodeHubMembershipChangedPayload({
        change: "member-removed",
        actingPrincipal: { kind: "local-window" },
        memberId: id,
        sequence: 3,
      }).change,
    ).toBe("member-removed");
    expect(() =>
      decodeHubMembershipChangedPayload({
        change: "granted-root",
        actingPrincipal: { kind: "local-window" },
      }),
    ).toThrow();
    expect(() => decodeHubMembershipChangedPayload({ change: "member-removed" })).toThrow();
  });
});
