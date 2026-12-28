import { decodeProjectId, decodeWindowId } from "@octant/contracts";
import type { ActivityKind } from "@octant/contracts/code-home-activity";
import { defaultWindowWorkspace } from "@octant/domain/shell-policy";
import { describe, expect, it } from "vitest";
import { createActivityThreadReader } from "./activityThreadReader";

const windowId = decodeWindowId("83000000-0000-4000-8000-0000000000aa");
const phone = decodeWindowId("83000000-0000-4000-8000-0000000000bb");
const projectId = decodeProjectId("83000000-0000-4000-8000-000000000004");
const threadId = "83000000-0000-4000-8000-000000000020";
const purged = "83000000-0000-4000-8000-000000000021";

/** A window with no Project open, and a phone somebody paired with less than full access. */
const canRead = createActivityThreadReader({
  isPurged: (id) => id === purged,
  readCodeThread: () => ({ projectId }),
  readWorkThread: () => ({ projectId }),
  readChatThread: () => ({ projectId, lifecycle: "active" }),
  canAccessCodeProject: () => false,
  readWindowReach: (id) => (id === windowId ? defaultWindowWorkspace(windowId) : undefined),
  isPairedDevice: (id) => id === phone,
  isPersonPairedDevice: () => false,
});

const ask = (
  card: ActivityKind,
  mode: "chat" | "work" | "code",
  over: { readonly windowId?: typeof windowId; readonly threadId?: string } = {},
) => canRead({ windowId, card, mode, threadId, projectId: String(projectId), ...over });

describe("the activity thread reader", () => {
  it.each(["chat", "work", "code"] as const)(
    "counts a finished %s run whichever Project the window has open",
    async (mode) => {
      expect(await ask("runs", mode)).toBe(true);
      expect(await ask("prs-merged", mode)).toBe(false);
    },
  );

  it("keeps a paired device to the Projects it may reach", async () => {
    expect(await ask("runs", "work", { windowId: phone })).toBe(false);
    expect(await ask("runs", "code", { windowId: phone })).toBe(false);
  });

  it("never counts a purged thread or a run witnessed in another Project", async () => {
    expect(await ask("runs", "code", { threadId: purged })).toBe(false);
    expect(
      await canRead({ windowId, card: "runs", mode: "work", threadId, projectId: "elsewhere" }),
    ).toBe(false);
  });
});
