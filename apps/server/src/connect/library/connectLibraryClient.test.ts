// What this computer makes of the answers it gets about the artifact library.

import { CONNECT_LIBRARY_MOST_PLACES } from "@octant/contracts/connect-library-store";
import { describe, expect, it } from "vitest";
import type { ConnectBytes } from "../connectClient";
import { ConnectLibraryClient } from "./connectLibraryClient";

const answer = (status: number, body: unknown) =>
  ({ status, bytes: Buffer.from(JSON.stringify(body)) }) as ConnectBytes;
const BUSY = answer(429, { status: "refused", kind: "too-many", retryAfterSeconds: 10 });
const ROW = "11111111-1111-4111-8111-111111111111";
const CHANGE = { row: ROW, number: 3, kind: "change", bytes: new Uint8Array(4) } as never;

/** One whose service gives these answers, one after the other, and the last from then on. */
function asking(...answers: ReadonlyArray<ConnectBytes>) {
  const waited: number[] = [];
  let asked = 0;
  const client = new ConnectLibraryClient({
    ask: async () => answers[Math.min(asked++, answers.length - 1)] ?? "unavailable",
    wait: async (ms) => void waited.push(ms),
  });
  return { client, waited, asked: () => asked };
}

describe("a file that is told to wait", () => {
  it("is sent again after that", async () => {
    const { client, waited } = asking(BUSY, BUSY, answer(200, { status: "done" }));
    expect(await client.send(CHANGE, () => true)).toEqual({ status: "ok", value: "done" });
    expect(waited).toEqual([10_000, 10_000]);
  });

  it("is not sent again once it is not to go any more", async () => {
    const { asked, client, waited } = asking(BUSY, answer(200, { status: "done" }));
    const sent = await client.send(CHANGE, () => waited.length === 0);
    expect(sent).toEqual({ status: "refused", kind: "too-many" });
    expect(asked()).toBe(1);
  });
});

it("does not go by a service that names more places than there can be", async () => {
  const state = (...newest: ReadonlyArray<number>) =>
    answer(200, {
      status: "ok",
      takes: true,
      space: { bytes: 0, mostBytes: 1, files: 0, mostFiles: 1 },
      rows: newest.map((each, at) => ({
        row: ROW.replace(/^1/, String(at + 1)),
        list: "aa".repeat(32),
        entry: "bb".repeat(32),
        statement: at + 1,
        newest: each,
        empty: 0,
        sentAt: "2026-12-27T10:00:00.000Z",
      })),
      over: [],
    });
  const most = CONNECT_LIBRARY_MOST_PLACES;
  expect((await asking(state(most)).client.state()).status).toBe("ok");
  const refused = { status: "refused", kind: "not-connect" };
  expect(await asking(state(Number.MAX_SAFE_INTEGER)).client.state()).toEqual(refused);
  expect(await asking(state(most, most, 1)).client.state()).toEqual(refused);
});
