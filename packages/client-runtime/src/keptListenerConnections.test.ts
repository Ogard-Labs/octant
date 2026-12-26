import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KeptComputerConnections, KeptListenerConnections } from "./keptListenerConnections";
import {
  createExchangeListenerFetch,
  type ListenerConnection,
  type PinnedListenerExchangePort,
  type PinnedListenerExchangeRead,
} from "./pinnedListenerExchange";
import { ListenerUnreachable, type ListenerOriginTrust } from "./remoteListenerTrust";

const ORIGIN = "https://laptop.tail1234.ts.net:8443";
const PIN = `sha256-${Buffer.alloc(32, 1).toString("base64url")}`;
const OTHER_PIN = `sha256-${Buffer.alloc(32, 2).toString("base64url")}`;
const PINNED: ListenerOriginTrust = { current: { kind: "pinned", pin: PIN } };
const KEEPS = "Connection: keep-alive\r\nKeep-Alive: timeout=60\r\n";
const OK = `HTTP/1.1 200 OK\r\n${KEEPS}Content-Length: 2\r\n\r\nok`;

/** One connection to the computer below: what was written on it, and what it says back. */
class Line {
  readonly requests: string[] = [];
  closed = false;
  #waiting: ((read: PinnedListenerExchangeRead) => void) | undefined;
  readonly #said: PinnedListenerExchangeRead[] = [];

  /** `METHOD /path` of each request. */
  get asked(): ReadonlyArray<string> {
    return this.requests.map((request) => request.split(" ", 2).join(" "));
  }

  say(text: string): void {
    this.#tell({ status: "data", chunk: new Uint8Array(Buffer.from(text, "latin1")) });
  }

  hangUp(): void {
    this.#tell({ status: "end" });
  }

  read(): Promise<PinnedListenerExchangeRead> {
    const next = this.#said.shift();
    if (next !== undefined) return Promise.resolve(next);
    return new Promise((resolve) => {
      this.#waiting = resolve;
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.hangUp();
  }

  #tell(read: PinnedListenerExchangeRead): void {
    const waiting = this.#waiting;
    this.#waiting = undefined;
    if (waiting === undefined) this.#said.push(read);
    else waiting(read);
  }
}

/** A computer that answers each request with `answer`; undefined says nothing. */
function computer(
  answer: (request: string, line: Line) => string | undefined = () => OK,
  options: { readonly oneRequestEach?: boolean } = {},
) {
  const lines: Line[] = [];
  const port: PinnedListenerExchangePort = {
    resolve: async () => [],
    open: async ({ request }) => {
      const line = new Line();
      lines.push(line);
      const hear = (bytes: Uint8Array): void => {
        const text = Buffer.from(bytes).toString("latin1");
        if (text === "") return;
        line.requests.push(text);
        const said = answer(text, line);
        if (said !== undefined) line.say(said);
      };
      hear(request);
      return {
        status: "opened",
        servedPin: PIN,
        read: () => line.read(),
        ...(options.oneRequestEach === true ? {} : { write: hear }),
        close: () => line.close(),
      };
    },
  };
  return { port, lines };
}

function listenerFetch(
  port: PinnedListenerExchangePort,
  kept: KeptListenerConnections<ListenerConnection> = new KeptListenerConnections(),
  trust: ListenerOriginTrust = PINNED,
) {
  const fetch = createExchangeListenerFetch({
    origin: ORIGIN,
    trust,
    port,
    throughRelay: true,
    kept,
  });
  return {
    kept,
    get: (path: string, init?: RequestInit) => fetch(`${ORIGIN}${path}`, init),
    post: (path: string) => fetch(`${ORIGIN}${path}`, { method: "POST", body: "{}" }),
  };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a connection whose answer was read to its end", () => {
  it("carries the next request", async () => {
    const { port, lines } = computer();
    const { get, post } = listenerFetch(port);

    expect(await (await get("/api/thread-list")).text()).toBe("ok");
    expect(await (await post("/api/chat/commands")).text()).toBe("ok");

    expect(lines.map((line) => line.asked)).toEqual([
      ["GET /api/thread-list", "POST /api/chat/commands"],
    ]);
    expect(lines[0]?.requests[0]).toContain("\r\nConnection: keep-alive\r\n");
  });

  it("is free again when a streamed answer ends", async () => {
    const { port, lines } = computer(
      () => `HTTP/1.1 200 OK\r\n${KEEPS}Transfer-Encoding: chunked\r\n\r\n4\r\n{}\r\n\r\n0\r\n\r\n`,
    );
    const { get } = listenerFetch(port);

    await (await get("/api/chat/threads/one/events")).text();
    await (await get("/api/chat/threads/one/events")).text();

    expect(lines).toHaveLength(1);
  });

  it("is free again when nobody reads a short answer", async () => {
    const { port, lines } = computer();
    const { get, post } = listenerFetch(port);

    await post("/api/chat/commands");
    await settle();
    await get("/api/chat/threads/one/window");

    expect(lines).toHaveLength(1);
  });

  it("carries one request at a time", async () => {
    const { port, lines } = computer((request) =>
      request.startsWith("GET /slow") ? undefined : OK,
    );
    const { get } = listenerFetch(port);

    void get("/slow").catch(() => undefined);
    await settle();
    await (await get("/quick")).text();
    await (await get("/quick")).text();

    expect(lines.map((line) => line.asked)).toEqual([["GET /slow"], ["GET /quick", "GET /quick"]]);
  });

  it.each([
    ["the computer does not say how long it waits", "Connection: keep-alive\r\n"],
    ["the computer closes it", "Connection: close\r\nKeep-Alive: timeout=60\r\n"],
    ["the computer waits for no time at all", "Keep-Alive: timeout=0\r\n"],
  ])("is closed when %s", async (_why, headers) => {
    const { port, lines } = computer(
      () => `HTTP/1.1 200 OK\r\n${headers}Content-Length: 2\r\n\r\nok`,
    );
    const { get } = listenerFetch(port);

    await (await get("/one")).text();
    await (await get("/two")).text();

    expect(lines.map((line) => [line.asked, line.closed])).toEqual([
      [["GET /one"], true],
      [["GET /two"], true],
    ]);
  });

  it("is closed when bytes follow the answer", async () => {
    const { port, lines } = computer(() => `${OK}more`);
    const { get } = listenerFetch(port);

    await (await get("/one")).text();
    await (await get("/two")).text();

    expect(lines.map((line) => line.closed)).toEqual([true, true]);
  });

  it("is closed where a connection takes one request", async () => {
    const { port, lines } = computer(undefined, { oneRequestEach: true });
    const { get } = listenerFetch(port);

    await (await get("/one")).text();
    await (await get("/two")).text();

    expect(lines.map((line) => line.closed)).toEqual([true, true]);
  });
});

describe("an answer that did not come to its end", () => {
  it("closes its connection when the reader stops, and when the request is given up", async () => {
    const { port, lines } = computer(
      () => `HTTP/1.1 200 OK\r\n${KEEPS}Transfer-Encoding: chunked\r\n\r\n4\r\n{}\r\n\r\n`,
    );
    const { get } = listenerFetch(port);

    await (await get("/one")).body?.cancel();
    const giveUp = new AbortController();
    const second = await get("/two", { signal: giveUp.signal });
    giveUp.abort();

    await expect(second.text()).rejects.toThrow();
    expect(lines.map((line) => line.closed)).toEqual([true, true]);
  });

  it("does not close a connection that carries someone else's request by then", async () => {
    const { port, lines } = computer((request) =>
      request.startsWith("GET /two") ? undefined : OK,
    );
    const { get } = listenerFetch(port);

    const first = await get("/one");
    await settle();
    const second = get("/two");
    await settle();
    await first.body?.cancel();
    lines[0]?.say(OK);

    expect(await (await second).text()).toBe("ok");
    expect(lines.map((line) => line.asked)).toEqual([["GET /one", "GET /two"]]);
  });
});

describe("a connection nothing was heard on for a while", () => {
  it("is asked something harmless before it carries a request", async () => {
    const { port, lines } = computer();
    const { get, post } = listenerFetch(port);

    await (await get("/one")).text();
    await vi.advanceTimersByTimeAsync(10_000);
    await (await post("/api/chat/commands")).text();

    expect(lines.map((line) => line.asked)).toEqual([
      ["GET /one", "GET /health", "POST /api/chat/commands"],
    ]);
  });

  it("is given up when it stays silent, and the request goes on a new one only", async () => {
    let gone = false;
    const { port, lines } = computer((_request, line) =>
      gone && line === lines[0] ? undefined : OK,
    );
    const { get, post } = listenerFetch(port);

    await (await get("/one")).text();
    await vi.advanceTimersByTimeAsync(10_000);
    gone = true;
    const sent = post("/api/chat/commands");
    await vi.advanceTimersByTimeAsync(1_500);

    expect(await (await sent).text()).toBe("ok");
    expect(lines.map((line) => [line.asked, line.closed])).toEqual([
      [["GET /one", "GET /health"], true],
      [["POST /api/chat/commands"], false],
    ]);
  });

  it("is asked on its own when the way to the computer changed and another connection answers", async () => {
    let gone: ReadonlyArray<Line> = [];
    const answers: Array<() => void> = [];
    const { port, lines } = computer((request, line) => {
      if (gone.includes(line)) return undefined;
      // Answered together, so each request has a connection of its own.
      if (request.startsWith("GET /early")) {
        answers.push(() => line.say(OK));
        return undefined;
      }
      return OK;
    });
    const { get, post } = listenerFetch(port);
    const early = ["/early/1", "/early/2", "/early/3"].map((path) => get(path));
    await settle();
    for (const answer of answers) answer();
    for (const answer of await Promise.all(early)) await answer.text();
    expect(lines).toHaveLength(3);

    // The phone left Wi-Fi, and nobody told it about these three.
    gone = [...lines];
    await vi.advanceTimersByTimeAsync(30_000);
    await (await get("/api/remote/hello?nonce=1")).text();
    const sent = [get("/one"), post("/api/chat/commands"), get("/three")];
    await vi.advanceTimersByTimeAsync(1_500);

    for (const answer of await Promise.all(sent)) expect(await answer.text()).toBe("ok");
    for (const line of gone) {
      expect(line.asked.slice(1).every((asked) => asked === "GET /health")).toBe(true);
      expect(line.closed).toBe(true);
    }
    const commands = lines.flatMap((line) =>
      line.asked.filter((asked) => asked.startsWith("POST")),
    );
    expect(commands).toEqual(["POST /api/chat/commands"]);
  });

  it("is closed before the computer would close it", async () => {
    const { port, lines } = computer();
    const { get } = listenerFetch(port);

    await (await get("/one")).text();
    await vi.advanceTimersByTimeAsync(54_000);
    expect(lines[0]?.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(2_000);

    expect(lines[0]?.closed).toBe(true);
  });

  it("leaves when the computer closes it first", async () => {
    const { port, lines } = computer();
    const { get } = listenerFetch(port);

    await (await get("/one")).text();
    lines[0]?.hangUp();
    await settle();
    await (await get("/two")).text();

    expect(lines.map((line) => line.asked)).toEqual([["GET /one"], ["GET /two"]]);
  });
});

describe("a request lost with a kept connection", () => {
  it("fails as one the computer may have, and is not sent again", async () => {
    const { port, lines } = computer((request, line) => {
      if (!request.startsWith("POST")) return OK;
      line.hangUp();
      return undefined;
    });
    const { get, post } = listenerFetch(port);

    await (await get("/one")).text();
    const error: unknown = await post("/api/work/turns").catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(TypeError);
    expect(error).not.toBeInstanceOf(ListenerUnreachable);
    expect(lines.map((line) => line.asked)).toEqual([["GET /one", "POST /api/work/turns"]]);
  });
});

describe("what never uses a kept connection", () => {
  it("is a hello, whose own connection is kept afterwards", async () => {
    const { port, lines } = computer();
    const { get } = listenerFetch(port);

    await (await get("/one")).text();
    await (await get("/api/remote/hello?nonce=1")).text();
    await (await get("/two")).text();

    expect(lines.map((line) => line.asked)).toEqual([
      ["GET /one"],
      // Opened beside the hello for what may follow it.
      [],
      ["GET /api/remote/hello?nonce=1", "GET /two"],
    ]);
  });

  it("is a request while another key is on its way in, or under a key no longer accepted", async () => {
    const { port, lines } = computer();
    const kept = new KeptListenerConnections<ListenerConnection>();
    await (await listenerFetch(port, kept).get("/one")).text();

    const staged = listenerFetch(port, kept, {
      ...PINNED,
      staged: {
        trust: { kind: "pinned", pin: OTHER_PIN },
        until: new Date(Date.now() + 60_000).toISOString(),
      },
    });
    await (await staged.get("/two")).text();
    expect(lines.map((line) => line.asked)).toEqual([["GET /one"], [], ["GET /two"]]);
    // No other request could have used it.
    expect(lines[2]?.requests[0]).toContain("\r\nConnection: close\r\n");
    expect(lines[2]?.closed).toBe(true);

    const changed = listenerFetch(port, kept, { current: { kind: "pinned", pin: OTHER_PIN } });
    await changed.get("/three").catch(() => undefined);
    expect(lines.map((line) => [line.asked, line.closed])).toEqual([
      [["GET /one"], true],
      [[], true],
      [["GET /two"], true],
      [["GET /three"], true],
    ]);
  });
});

describe("connections opened beside a hello", () => {
  const HELLO = "/api/remote/hello?nonce=1";

  it("carry what the app asks for together once the computer answered", async () => {
    const { port, lines } = computer();
    const { get, kept } = listenerFetch(port);
    await (await get(HELLO)).text();
    await settle();
    expect(kept.waiting).toBe(3);

    await Promise.all(["/one", "/two", "/three"].map(async (path) => (await get(path)).text()));
    expect(lines).toHaveLength(3);
    expect(lines.flatMap((line) => line.asked).sort()).toEqual([
      "GET /api/remote/hello?nonce=1",
      "GET /one",
      "GET /three",
      "GET /two",
    ]);
  });

  it("are no more than are missing, and leave when nothing uses them", async () => {
    const { port, lines } = computer();
    const { get, kept } = listenerFetch(port);
    await (await get(HELLO)).text();
    await settle();
    await (await get(HELLO)).text();
    await settle();
    expect(lines).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(lines.filter((line) => !line.closed).flatMap((line) => line.asked)).toEqual([
      "GET /api/remote/hello?nonce=1",
      "GET /api/remote/hello?nonce=1",
    ]);
    kept.stop();
  });

  it("are closed when the app was locked while they opened", async () => {
    const { port, lines } = computer();
    const opening: Array<() => void> = [];
    const { get, kept } = listenerFetch({
      ...port,
      open: async (request) => {
        if (request.request.byteLength === 0) {
          await new Promise<void>((resolve) => opening.push(resolve));
        }
        return await port.open(request);
      },
    });
    await (await get(HELLO)).text();
    kept.stop();
    for (const open of opening) open();
    await settle();
    expect(lines).toHaveLength(3);
    expect(lines.every((line) => line.closed)).toBe(true);
  });

  it("say nothing when they do not open, and are none where a connection takes one request", async () => {
    const { port, lines } = computer();
    const { get, kept } = listenerFetch({
      ...port,
      open: async (request) =>
        request.request.byteLength === 0
          ? { status: "failed", reason: "unreachable" }
          : await port.open(request),
    });
    expect(await (await get(HELLO)).text()).toBe("ok");
    await settle();
    expect(kept.waiting).toBe(1);
    expect(lines).toHaveLength(1);

    const single = computer(undefined, { oneRequestEach: true });
    await (await listenerFetch(single.port).get(HELLO)).text();
    await settle();
    expect(single.lines.every((line) => line.closed)).toBe(true);
  });
});

describe("the connections an app keeps", () => {
  const ADA = "https://connect.example.com ada";
  const through = (
    computers: KeptComputerConnections<ListenerConnection>,
    port: PinnedListenerExchangePort,
    signIn = ADA,
  ) => listenerFetch(port, computers.to(ORIGIN, "pairing", signIn));

  it("are at most eight for one computer, and the longest unused leaves", async () => {
    const held: Array<() => void> = [];
    const { port, lines } = computer((_request, line) => {
      held.push(() => line.say(OK));
      return undefined;
    });
    const { get } = listenerFetch(port);

    const asked = Array.from({ length: 10 }, (_, index) => get(`/${index}`));
    await settle();
    for (const say of held) say();
    await Promise.all(asked.map(async (answer) => (await answer).text()));

    expect(lines.map((line) => line.closed)).toEqual(lines.map((_, index) => index < 2));
    expect(lines).toHaveLength(10);
  });

  it("end with the pairing they were opened under, with the computer, and with the app", async () => {
    const { port, lines } = computer();
    const computers = new KeptComputerConnections<ListenerConnection>();

    await (await through(computers, port).get("/one")).text();
    computers.to(ORIGIN, "another pairing", ADA);
    expect(lines[0]?.closed).toBe(true);

    await (await through(computers, port).get("/two")).text();
    computers.forget(ORIGIN);
    expect(lines[1]?.closed).toBe(true);

    await (await through(computers, port).get("/three")).text();
    computers.stop();
    expect(lines[2]?.closed).toBe(true);
  });

  it("end with the sign-in they were opened under", async () => {
    const { port, lines } = computer();
    const computers = new KeptComputerConnections<ListenerConnection>();

    await (await through(computers, port).get("/one")).text();
    computers.signedInAs(ADA);
    expect(lines.map((line) => line.closed)).toEqual([false]);

    const grace = through(computers, port, "https://connect.example.com grace");
    expect(lines.map((line) => line.closed)).toEqual([true]);
    await (await grace.get("/two")).text();
    computers.signedInAs(undefined);
    expect(lines.map((line) => line.closed)).toEqual([true, true]);
  });

  it("take back nothing that was in use when they ended, and nothing while the app is locked", async () => {
    const { port, lines } = computer(() => undefined);
    const computers = new KeptComputerConnections<ListenerConnection>();

    const before = through(computers, port).get("/one");
    await settle();
    computers.stop();
    const locked = through(computers, port).get("/two");
    await settle();
    for (const line of lines) line.say(OK);
    await Promise.all([before, locked].map(async (answer) => (await answer).text()));
    expect(lines.map((line) => line.closed)).toEqual([true, true]);

    computers.resume();
    const unlocked = through(computers, port).get("/three");
    await settle();
    lines[2]?.say(OK);
    await (await unlocked).text();
    expect(lines[2]?.closed).toBe(false);
  });
});
