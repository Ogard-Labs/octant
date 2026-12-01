import { describe, expect, it } from "vitest";
import { botAccessibleName, botStatus, type BotActivity } from "./botStatus";

const quiet: BotActivity = { asks: 0, replying: false, failed: false, unread: false };

describe("a bot's status", () => {
  it("puts what the bot asks of the person before everything else", () => {
    const activity = { asks: 2, replying: true, failed: true, unread: true };
    expect(botStatus(activity)).toBe("needs-you");
    expect(botAccessibleName("Navigator", activity)).toBe("Navigator, 2 waiting for you");
  });

  it("says a reply is on its way before an earlier reply failed or went unseen", () => {
    expect(botStatus({ ...quiet, replying: true, failed: true, unread: true })).toBe("working");
    expect(botAccessibleName("Navigator", { ...quiet, replying: true })).toBe(
      "Navigator, replying",
    );
  });

  it("says a failed reply before an unseen one", () => {
    expect(botStatus({ ...quiet, failed: true, unread: true })).toBe("failed");
    expect(botAccessibleName("Navigator", { ...quiet, failed: true })).toBe(
      "Navigator, reply failed",
    );
    expect(botAccessibleName("Navigator", { ...quiet, unread: true })).toBe("Navigator, new reply");
  });

  it("is only its name when nothing is going on", () => {
    expect(botStatus(quiet)).toBe("idle");
    expect(botAccessibleName("Navigator", quiet)).toBe("Navigator");
  });
});
