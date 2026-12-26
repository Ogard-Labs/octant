import { describe, expect, test } from "bun:test";
import { Pulse } from "./pulse.ts";
import type { RelayUse } from "./relay.ts";

const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 26, 8, 0);

const use = (carriedBytes: number, computers = 0, connections = 0): RelayUse => ({
  sockets: 0,
  mostSockets: 0,
  silent: 0,
  waitingBytes: 0,
  accounts: [],
  carriedBytes,
  computers,
  connections,
});

describe("the day the panel draws", () => {
  test("adds up what was carried in each half hour and keeps the most there were at once", () => {
    let now = START + 5 * MINUTE;
    const pulse = new Pulse(() => now);
    pulse.beat(use(100, 2, 7));
    now += 10 * MINUTE;
    pulse.beat(use(250, 1, 9));
    now += 20 * MINUTE;
    pulse.beat(use(300, 1, 1));
    expect(pulse.day()).toEqual({
      spanMs: 30 * MINUTE,
      spans: 48,
      points: [
        { at: START, carriedBytes: 250, computers: 2, connections: 9 },
        { at: START + 30 * MINUTE, carriedBytes: 50, computers: 1, connections: 1 },
      ],
    });
  });

  test("forgets what is more than a day old", () => {
    let now = START;
    const pulse = new Pulse(() => now);
    for (let half = 0; half < 60; half += 1) {
      pulse.beat(use(half));
      now += 30 * MINUTE;
    }
    const { points } = pulse.day();
    expect(points).toHaveLength(48);
    expect(points[0]?.at).toBe(START + 12 * 30 * MINUTE);
  });
});
