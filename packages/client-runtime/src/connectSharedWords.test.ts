import { decodeCanvasBlockId, decodeCanvasVersionId } from "@octant/contracts";
import type { ConnectSharedHostRefusalKind } from "@octant/contracts/connect-shared-host";
import { describe, expect, it } from "vitest";
import {
  connectSharedBothWords,
  connectSharedHeldBackWords,
  connectSharedInvitationMessage,
  connectSharedLacksWords,
  connectSharedRefusalWords,
  connectSharedRightLabel,
  connectSharedStandingWords,
  connectSharedWorkWords,
} from "./connectSharedWords";

describe("connectSharedWords", () => {
  it("gives plain words for every sharing refusal kind and names the other service when given", () => {
    const kinds: ReadonlyArray<ConnectSharedHostRefusalKind> = [
      "shares-off",
      "shares-full",
      "shares-people",
      "shares-limit",
      "shares-wait",
      "shares-busy",
      "shares-failed",
      "share-held",
      "share-over",
      "share-wrong",
      "share-later",
      "not-compared",
      "not-met",
      "is-in",
      "invitation-mistyped",
      "invitation-elsewhere",
      "invitation-own",
      "invitation-over",
      "artifact-elsewhere",
      "artifact-in-plan",
      "artifact-stays",
      "artifact-held-back",
      "artifact-too-large",
      "no-sign-in",
      "service-older",
    ];
    for (const kind of kinds) {
      expect(connectSharedRefusalWords(kind).length).toBeGreaterThan(10);
    }
    expect(
      connectSharedRefusalWords("invitation-elsewhere", {
        address: "https://connect.example.org",
      }),
    ).toContain("connect.example.org");
  });

  it("describes standings, concurrent edits, held-back blocks, lacking enclosures, and kept work", () => {
    const blockId = decodeCanvasBlockId("block-1");
    const versionId = decodeCanvasVersionId("11111111-1111-4111-8111-111111111111");
    expect(connectSharedRightLabel("view")).toBe("Can view");
    expect(connectSharedRightLabel("edit")).toBe("Can edit");
    expect(connectSharedHeldBackWords({ reason: "acts", blockId })).toContain("block-1");
    expect(connectSharedStandingWords({ kind: "held" }, { isOwner: true }).detail).toContain(
      "Begin this share anew",
    );
    expect(
      connectSharedStandingWords({ kind: "waits-for", computers: [], isStranger: true }).detail,
    ).toContain("eight digits");
    expect(connectSharedBothWords({ versionId, twice: [blockId], aside: [] })).toContain(
      "stands twice",
    );
    expect(connectSharedLacksWords({ coming: { things: 2, bytes: 2048 }, missing: 1 })).toContain(
      "2 pictures, videos and fonts",
    );
    expect(connectSharedWorkWords("unsent")).toContain("30 days");
  });

  it("formats a plain-text invitation without turning the code into a clickable URL", () => {
    const code = "[octant-share abcdefghij]";
    const message = connectSharedInvitationMessage({ inviterName: "Anna", code });
    expect(message).toContain("Anna wants to share an artifact with you in Octant.");
    expect(message).toContain(code);
    expect(message).toContain("Artifacts › Shared");
    expect(message).not.toMatch(/https?:\/\/.*octant-share/);
  });
});
