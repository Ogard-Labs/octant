import { describe, expect, it } from "vitest";
import { latin1Bytes } from "./latin1";
import {
  LOOPBACK_MAX_HEAD_BYTES,
  loopbackResponseHead,
  LoopbackRequestReader,
  type LoopbackSocket,
} from "./mobileSiteHttp";

/** A connection that hands over `parts` one read at a time, then ends. */
function sending(...parts: ReadonlyArray<string>): LoopbackSocket {
  const queue = parts.map(latin1Bytes);
  return {
    read: async () => queue.shift(),
    write: async () => true,
    end: () => undefined,
    close: () => undefined,
  };
}

const HEAD = "GET /a?b=1 HTTP/1.1\r\nHost: 127.0.0.1:50000\r\n\r\n";

async function headOf(...parts: ReadonlyArray<string>) {
  return await new LoopbackRequestReader(sending(...parts)).head();
}

describe("the phone's loopback request reader", () => {
  it("reads a head the same whether it comes whole or one byte at a time", async () => {
    const expected = {
      status: "read",
      head: { method: "GET", target: "/a?b=1", headers: [["host", "127.0.0.1:50000"]] },
    };
    await expect(headOf(HEAD)).resolves.toEqual(expected);
    await expect(headOf(...HEAD)).resolves.toEqual(expected);
  });

  it.each([
    ["a whole address, as a proxy takes it", "GET http://other.test/ HTTP/1.1\r\nHost: a\r\n\r\n"],
    ["a host-relative address", "GET //other.test/ HTTP/1.1\r\nHost: a\r\n\r\n"],
    ["no host", "GET / HTTP/1.1\r\n\r\n"],
    ["two hosts", "GET / HTTP/1.1\r\nHost: a\r\nHost: b\r\n\r\n"],
    ["a space before the colon", "GET / HTTP/1.1\r\nHost: a\r\nCookie : b\r\n\r\n"],
    ["a folded line", "GET / HTTP/1.1\r\nHost: a\r\nCookie: b\r\n c\r\n\r\n"],
    ["a bare line feed in a value", "GET / HTTP/1.1\r\nHost: a\r\nCookie: b\nX: c\r\n\r\n"],
    [
      "a length and chunks at once",
      "POST / HTTP/1.1\r\nHost: a\r\nContent-Length: 3\r\nTransfer-Encoding: chunked\r\n\r\n",
    ],
    ["two lengths", "POST / HTTP/1.1\r\nHost: a\r\nContent-Length: 3\r\nContent-Length: 3\r\n\r\n"],
    ["a signed length", "POST / HTTP/1.1\r\nHost: a\r\nContent-Length: +3\r\n\r\n"],
    [
      "an encoding it does not read",
      "POST / HTTP/1.1\r\nHost: a\r\nTransfer-Encoding: gzip, chunked\r\n\r\n",
    ],
    ["a lower-case method", "get / HTTP/1.1\r\nHost: a\r\n\r\n"],
  ])("refuses %s", async (_what, request) => {
    await expect(headOf(request)).resolves.toEqual({ status: "refused", code: 400 });
  });

  it("reads a long run of blanks inside a value at once", async () => {
    const value = `a${" ".repeat(60_000)}b`;
    const started = performance.now();
    await expect(
      headOf(`GET / HTTP/1.1\r\nHost: a\r\nX: \t ${value} \t\r\n\r\n`),
    ).resolves.toMatchObject({
      status: "read",
      head: {
        headers: [
          ["host", "a"],
          ["x", value],
        ],
      },
    });
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("keeps every byte of a value from 0x80 up as it came", async () => {
    const high = Array.from({ length: 128 }, (_, at) => String.fromCharCode(0x80 + at)).join("");
    await expect(
      headOf(`GET / HTTP/1.1\r\nHost: a\r\nCookie: ${high}\r\n\r\n`),
    ).resolves.toMatchObject({
      status: "read",
      head: {
        headers: [
          ["host", "a"],
          ["cookie", high],
        ],
      },
    });
  });

  it("refuses another version, and a head larger than it holds", async () => {
    await expect(headOf("GET / HTTP/1.0\r\nHost: a\r\n\r\n")).resolves.toEqual({
      status: "refused",
      code: 505,
    });
    await expect(
      headOf("GET / HTTP/1.1\r\n", ...Array.from({ length: 20 }, () => "a".repeat(4_096))),
    ).resolves.toEqual({ status: "refused", code: 431 });
    expect(20 * 4_096).toBeGreaterThan(LOOPBACK_MAX_HEAD_BYTES);
  });

  it("reads a request that stops short as gone, in its head and in its body", async () => {
    await expect(headOf("GET / HT")).resolves.toEqual({ status: "gone" });
    const reader = new LoopbackRequestReader(
      sending("POST / HTTP/1.1\r\nHost: a\r\nContent-Length: 5\r\n\r\nab"),
    );
    const read = await reader.head();
    if (read.status !== "read") throw new Error(read.status);
    await expect(reader.body(read.head, 10)).resolves.toEqual({ status: "gone" });
  });

  it("reads a body by its length and by its chunks, and keeps what follows", async () => {
    const byLength = new LoopbackRequestReader(
      sending("POST / HTTP/1.1\r\nHost: a\r\nContent-Length: 5\r\n\r\nhe", "llo!!"),
    );
    const first = await byLength.head();
    if (first.status !== "read") throw new Error(first.status);
    await expect(byLength.body(first.head, 5)).resolves.toEqual({
      status: "read",
      body: latin1Bytes("hello"),
    });
    expect(byLength.takeRest()).toEqual(latin1Bytes("!!"));

    const byChunks = new LoopbackRequestReader(
      sending(
        "POST / HTTP/1.1\r\nHost: a\r\nTransfer-Encoding: chunked\r\n\r\n",
        ..."3;x=1\r\nhel\r\n2\r\nlo\r\n0\r\nT: 1\r\n\r\n",
      ),
    );
    const second = await byChunks.head();
    if (second.status !== "read") throw new Error(second.status);
    await expect(byChunks.body(second.head, 5)).resolves.toEqual({
      status: "read",
      body: latin1Bytes("hello"),
    });
  });

  it("refuses a body over the limit, announced or found out on the way", async () => {
    for (const request of [
      "POST / HTTP/1.1\r\nHost: a\r\nContent-Length: 5\r\n\r\nhello",
      "POST / HTTP/1.1\r\nHost: a\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nhel\r\n2\r\nlo\r\n0\r\n\r\n",
    ]) {
      const reader = new LoopbackRequestReader(sending(request));
      const read = await reader.head();
      if (read.status !== "read") throw new Error(read.status);
      await expect(reader.body(read.head, 4)).resolves.toEqual({ status: "refused", code: 413 });
    }
  });

  it("never writes a header that would end the reply's head early", () => {
    expect(() => loopbackResponseHead(200, [["x", "a\r\nSet-Cookie: b"]])).toThrow(TypeError);
    expect(() => loopbackResponseHead(200, [["x y", "a"]])).toThrow(TypeError);
  });
});
