import { describe, expect, it } from "vitest";
import { queueControl, queuedMessageRows } from "./queuedMessageRows";

const item = (overrides: Record<string, unknown>) => ({
  messageId: "00000000-0000-4000-8000-000000000301",
  status: "queued",
  revision: 1,
  createdAt: "2026-11-26T09:00:00.000Z",
  payload: { mode: "work", prompt: "Also update the docs" },
  ...overrides,
});

const queue = (items: ReadonlyArray<unknown>, held: object = {}) =>
  ({ paused: false, items, ...held }) as never;

describe("the phone's queued messages", () => {
  it("lists each waiting message with its words, and only a waiting one can change", () => {
    const rows = queuedMessageRows(
      queue([
        item({}),
        item({ messageId: "00000000-0000-4000-8000-000000000302", status: "dispatching" }),
        item({ messageId: "00000000-0000-4000-8000-000000000303", steering: true }),
        item({ messageId: "00000000-0000-4000-8000-000000000304", payload: undefined }),
      ]),
      true,
    );
    expect(rows.map((row) => [row.text, row.actions, row.moves])).toEqual([
      ["Also update the docs", ["edit", "send-now", "remove"], { up: false, down: true }],
      ["Also update the docs", [], { up: false, down: false }],
      ["Also update the docs", [], { up: false, down: false }],
      // Only removing it lets the queue go on.
      ["This message cannot be read here.", ["remove"], { up: true, down: false }],
    ]);
  });

  it("sends nothing now from a held queue, and resumes one only when the computer would", () => {
    const waiting = [
      item({}),
      item({ messageId: "00000000-0000-4000-8000-000000000302", payload: undefined }),
    ];
    const paused = queue(waiting.slice(0, 1), { paused: true });
    expect(queuedMessageRows(paused, true)[0]?.actions).toEqual(["edit", "remove"]);
    expect(queueControl(paused)).toBe("resume");
    expect(queueControl(queue([], { holdReason: "failed" }))).toBe("resume");
    expect(queueControl(queue(waiting, { holdReason: "content-unavailable" }))).toBeUndefined();
    expect(
      queueControl(queue([item({ status: "dispatching" })], { holdReason: "delivery-unknown" })),
    ).toBeUndefined();
    expect(queueControl(queue(waiting))).toBe("pause");
    expect(queueControl(queue(waiting.slice(0, 1)))).toBeUndefined();
  });

  it("shows queued messages with no Edit, Send now, or Remove actions on a phone paired read-only", () => {
    const rows = queuedMessageRows(
      queue([
        item({}),
        item({
          messageId: "00000000-0000-4000-8000-000000000305",
          payload: { mode: "work", prompt: "Then check tests" },
        }),
      ]),
      false,
    );
    const still = { up: false, down: false };
    expect(rows.map((row) => [row.text, row.actions, row.moves])).toEqual([
      ["Also update the docs", [], still],
      ["Then check tests", [], still],
    ]);
  });
});
