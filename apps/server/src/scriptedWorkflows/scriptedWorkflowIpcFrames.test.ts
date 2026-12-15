import { describe, expect, it } from "vitest";
import {
  SCRIPTED_WORKFLOW_IPC_FRAME_BYTES,
  SCRIPTED_WORKFLOW_IPC_MESSAGE_BYTES,
  ScriptedWorkflowFrameReader,
  encodeScriptedWorkflowFrames,
} from "./scriptedWorkflowIpcFrames";

function framed(message: unknown): ReadonlyArray<string> {
  const encoded = encodeScriptedWorkflowFrames(message);
  if (encoded.status !== "framed") throw new Error("expected the message to be framed");
  return encoded.lines;
}

function readAll(text: string): {
  readonly messages: ReadonlyArray<unknown>;
  readonly broken?: string;
} {
  return new ScriptedWorkflowFrameReader().push(text);
}

/** A small deterministic generator, so a failing split can be reproduced. */
function lcg(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
}

describe("the workflow worker's frames", () => {
  it("cuts a long message into frames of at most 64 KiB and joins them back", () => {
    const message = { type: "log", line: "é€x".repeat(60_000) };
    const lines = framed(message);
    expect(lines.length).toBeGreaterThan(3);
    for (const line of lines) {
      expect(Buffer.byteLength(line)).toBeLessThanOrEqual(SCRIPTED_WORKFLOW_IPC_FRAME_BYTES);
      expect(line.endsWith("\n")).toBe(true);
    }
    expect(lines.slice(0, -1).every((line) => line.startsWith("+"))).toBe(true);
    expect(lines.at(-1)?.startsWith("=")).toBe(true);
    expect(readAll(lines.join(""))).toEqual({ messages: [message] });
  });

  it("never splits a surrogate pair across frames", () => {
    // An odd prefix shifts every pair across each possible cut position.
    for (const prefix of ["", "a", "ab", "abc"]) {
      const message = { text: prefix + "😀".repeat(40_000) };
      const lines = framed(message);
      expect(lines.length).toBeGreaterThan(1);
      for (const line of lines) {
        const body = line.slice(1, -1);
        expect(body.charCodeAt(0) >= 0xdc00 && body.charCodeAt(0) <= 0xdfff).toBe(false);
        const end = body.charCodeAt(body.length - 1);
        expect(end >= 0xd800 && end <= 0xdbff).toBe(false);
      }
      expect(readAll(lines.join(""))).toEqual({ messages: [message] });
    }
  });

  it("joins frames that arrive split at any byte", () => {
    // Chunks end anywhere, inside a surrogate pair too: the large message
    // fills its frames, so a split pair counted as two lone halves would read
    // as a frame over 64 KiB.
    const small = [{ type: "log", line: '😀 日本語 é \u2028 "q" \\ \u0001' }];
    const large = [
      { type: "log", line: "😀日本語é".repeat(15_000) },
      { type: "idle", answered: 3 },
    ];
    const random = lcg(7);
    for (const messages of [small, large]) {
      const text = messages.flatMap((message) => framed(message)).join("");
      for (let round = 0; round < 8; round += 1) {
        const reader = new ScriptedWorkflowFrameReader();
        const read: unknown[] = [];
        let at = 0;
        while (at < text.length) {
          const end = at + 1 + Math.floor(random() * (round % 2 === 0 ? 7 : 5_000));
          const result = reader.push(text.slice(at, end));
          expect(result.broken).toBeUndefined();
          read.push(...result.messages);
          at = end;
        }
        expect(read).toEqual(messages);
      }
    }
  });

  it("refuses a message over 1 MiB on both sides", () => {
    const huge = { text: "x".repeat(SCRIPTED_WORKFLOW_IPC_MESSAGE_BYTES) };
    expect(encodeScriptedWorkflowFrames(huge)).toMatchObject({ status: "too-large" });
    // A peer that skips the encoder: 17 full frames, then the reader stops.
    const body = "x".repeat(SCRIPTED_WORKFLOW_IPC_FRAME_BYTES - 2);
    const lines = Array.from({ length: 17 }, () => `+${body}\n`);
    const read = readAll(lines.join(""));
    expect(read.broken).toMatch(/1 MiB/);
    expect(read.messages).toEqual([]);
  });

  it("refuses a line over 64 KiB, a line without a marker, an empty continuation line, and text that is not JSON, and keeps the messages read before the fault", () => {
    const good = framed({ type: "idle", answered: 1 }).join("");
    const long = readAll(`${good}=${"x".repeat(SCRIPTED_WORKFLOW_IPC_FRAME_BYTES)}\n`);
    expect(long.broken).toMatch(/64 KiB/);
    expect(long.messages).toEqual([{ type: "idle", answered: 1 }]);

    const unfinished = readAll(`${good}=${"x".repeat(SCRIPTED_WORKFLOW_IPC_FRAME_BYTES)}`);
    expect(unfinished.broken).toMatch(/64 KiB/);

    const unmarked = readAll(`${good}{"type":"idle"}\n`);
    expect(unmarked.broken).toMatch(/not a frame/);
    expect(unmarked.messages).toEqual([{ type: "idle", answered: 1 }]);

    // Empty continuation lines carry no bytes, so only refusing them bounds a stream of them.
    const empty = readAll(`${good}${"+\n".repeat(1_000)}=null\n`);
    expect(empty.broken).toMatch(/continuation line is empty/);
    expect(empty.messages).toEqual([{ type: "idle", answered: 1 }]);

    const notJson = readAll(`${good}=not json\n`);
    expect(notJson.broken).toMatch(/not JSON/);
    expect(notJson.messages).toEqual([{ type: "idle", answered: 1 }]);

    const reader = new ScriptedWorkflowFrameReader();
    reader.push("=not json\n");
    expect(reader.push(good)).toMatchObject({ messages: [], broken: expect.any(String) });
  });
});
