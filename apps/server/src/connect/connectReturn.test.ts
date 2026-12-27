import { connect } from "node:net";
import { CONNECT_RETURN_PATH } from "@octant/contracts/octant-connect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openConnectReturn, type ConnectReturn, type ConnectReturned } from "./connectReturn";

const REQUEST = "5b0c7c1e-6f0a-4a43-9d6e-0d3c2f1b7a55";
const CODE = "c".repeat(32);
const open: ConnectReturn[] = [];
afterEach(() => {
  for (const each of open.splice(0)) each.close();
});

async function listener(
  options: {
    readonly returned?: ConnectReturned;
    readonly waits?: () => boolean;
    /** What signing in takes meanwhile. */
    readonly until?: Promise<unknown>;
  } = {},
) {
  const taken: string[] = [];
  const back = await openConnectReturn({
    requestId: () => (options.waits?.() === false ? undefined : REQUEST),
    take: async (code) => {
      taken.push(code);
      await options.until;
      return options.returned ?? "done";
    },
  });
  open.push(back);
  const url = `http://127.0.0.1:${String(back.port)}${CONNECT_RETURN_PATH}`;
  const post = (fields: Readonly<Record<string, string>>) =>
    fetch(url, { method: "POST", body: new URLSearchParams(fields) });
  const closed = async () => {
    await expect(post({ request: REQUEST, code: CODE })).rejects.toThrow();
  };
  return { back, closed, post, taken, url };
}

describe("the port a browser comes back to", () => {
  it("takes the answer to the sign-in that waits once, and closes", async () => {
    const { closed, post, taken } = await listener();
    const answer = await post({ request: REQUEST, code: CODE });
    expect(answer.status).toBe(200);
    expect(await answer.text()).toContain("You can go back to Octant.");
    expect(answer.headers.get("cache-control")).toBe("no-store");
    expect(answer.headers.get("content-security-policy")).toBe("default-src 'none'");
    expect(taken).toEqual([CODE]);
    await closed();
  });

  it("says so when it did not work, or was somebody else's, and closes all the same", async () => {
    for (const [returned, words] of [
      ["failed", "That did not work. Start again in Octant."],
      [
        "another-account",
        "That was another account, so nothing was changed. Start again in Octant.",
      ],
    ] as const) {
      const { closed, post } = await listener({ returned });
      const answer = await post({ request: REQUEST, code: CODE });
      expect(answer.status).toBe(400);
      expect(await answer.text()).toContain(words);
      await closed();
    }
  });

  it("gives the same answer to the same request once more, and closes only when it is known", async () => {
    let finish = () => undefined as void;
    let waits = true;
    const until = new Promise<void>((resolve) => (finish = resolve));
    const { back, closed, post, taken } = await listener({ until, waits: () => waits });
    const first = post({ request: REQUEST, code: CODE });
    await vi.waitFor(() => expect(taken).toHaveLength(1));
    // The sign-in no longer waits while it is being finished, and its port is let go of.
    waits = false;
    back.close();
    const again = post({ request: REQUEST, code: CODE });
    expect((await post({ request: REQUEST, code: "d".repeat(32) })).status).toBe(400);
    finish();
    for (const answer of await Promise.all([first, again])) {
      expect(answer.status).toBe(200);
      expect(await answer.text()).toContain("You can go back to Octant.");
    }
    expect(taken).toEqual([CODE]);
    await closed();
  });

  it("goes on waiting after another request, or something that is no answer", async () => {
    const { post, taken, url } = await listener();
    const form = { "content-type": "application/x-www-form-urlencoded" };
    const answer = `request=${REQUEST}&code=${CODE}`;
    const tried: ReadonlyArray<readonly [number, () => Promise<Response>]> = [
      [400, () => post({ request: "another", code: CODE })],
      [400, () => post({ request: REQUEST })],
      [400, () => post({ request: REQUEST, code: "4829 1507" })],
      [400, () => post({ request: REQUEST, code: CODE, more: "1" })],
      [405, () => fetch(url)],
      [404, () => fetch(`${url}?${answer}`)],
      [404, () => fetch(url.replace(CONNECT_RETURN_PATH, "/"), { method: "POST", body: answer })],
      [415, () => fetch(url, { method: "POST", body: answer })],
      [413, () => fetch(url, { method: "POST", headers: form, body: answer.padEnd(2_049, "&") })],
    ];
    for (const [status, ask] of tried) expect((await ask()).status).toBe(status);
    expect(taken).toEqual([]);
    expect((await post({ request: REQUEST, code: CODE })).status).toBe(200);
  });

  it("reads no body that does not say how long it is", async () => {
    const { back, taken } = await listener();
    const heard = await new Promise<string>((resolve) => {
      const socket = connect(back.port, "127.0.0.1");
      let said = "";
      socket.on("data", (chunk) => (said += chunk.toString()));
      socket.on("close", () => resolve(said));
      socket.write(
        `POST ${CONNECT_RETURN_PATH} HTTP/1.1\r\nhost: 127.0.0.1\r\ncontent-type: application/x-www-form-urlencoded\r\ntransfer-encoding: chunked\r\n\r\n`,
      );
    });
    expect(heard).toMatch(/^HTTP\/1\.1 411 /);
    expect(taken).toEqual([]);
  });

  it("takes one answer when two come at once", async () => {
    const { post, taken } = await listener();
    const answers = await Promise.allSettled([
      post({ request: REQUEST, code: CODE }),
      post({ request: REQUEST, code: "d".repeat(32) }),
    ]);
    const worked = answers.filter((each) => each.status === "fulfilled" && each.value.ok);
    expect(worked).toHaveLength(1);
    expect(taken).toHaveLength(1);
  });

  it("takes nothing once no sign-in waits, nor after it was closed", async () => {
    let waits = true;
    const { back, closed, post, taken } = await listener({ waits: () => waits });
    waits = false;
    expect((await post({ request: REQUEST, code: CODE })).status).toBe(400);
    expect((await post({ request: "undefined", code: CODE })).status).toBe(400);
    back.close();
    await closed();
    expect(taken).toEqual([]);
  });
});
