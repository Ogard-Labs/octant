import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runAdmin } from "./adminCli.ts";
import { proofFor, registration, testKey, type TestKey } from "./connect.test-support.ts";
import type { Mail } from "./mail.ts";
import { type ConnectService, startConnectService } from "./server.ts";
import { ConnectStore } from "./store.ts";

setDefaultTimeout(30_000);

const START = Date.parse("2026-12-26T08:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const ME = "me@example.com";

let folder = "";
let service: ConnectService | undefined;
let now = START;
let mails: Mail[] = [];

afterEach(() => {
  service?.stop();
  service = undefined;
  if (folder !== "") rmSync(folder, { recursive: true, force: true });
  folder = "";
  now = START;
  mails = [];
});

function start(): void {
  if (folder === "") folder = mkdtempSync(join(tmpdir(), "octant-sign-up-"));
  service = startConnectService(
    {
      host: "127.0.0.1",
      port: 0,
      address: undefined,
      dataDir: folder,
      firstEmail: ME,
      smtp: {
        host: "mail.example.com",
        port: 587,
        security: "starttls",
        user: undefined,
        password: undefined,
        from: "octant@example.com",
      },
      provider: undefined,
      share: undefined,
      trustProxy: true,
      accountMegabits: 200,
      maxSockets: 100,
      panel: undefined,
    },
    { clock: () => now, sendMail: async (mail) => void mails.push(mail) },
  );
}

function onStore<A>(act: (store: ConnectStore) => A): A {
  const store = new ConnectStore(folder, () => now);
  try {
    return act(store);
  } finally {
    store.close();
  }
}
const admin = (...args: string[]) => onStore((store) => runAdmin(args, store));

let caller = 0;
/** Each call comes from a network of its own unless it says which. */
async function post(path: string, value: unknown, key?: TestKey, network?: string): Promise<any> {
  caller += 1;
  const address = service?.address ?? "";
  const body = JSON.stringify(value);
  const proof =
    key === undefined
      ? undefined
      : proofFor(key, { method: "POST", path, body }, { address, at: now });
  const response = await fetch(`${address}${path}`, {
    method: "POST",
    headers: {
      "x-forwarded-for": network ?? `10.1.${String(caller >> 8)}.${String(caller & 255)}`,
      ...(proof === undefined ? {} : { "octant-connect-proof": proof }),
    },
    body,
  });
  return await response.json();
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

/** Asks for a code, and answers the one mail that followed, if any did. */
async function asks(email: string, key = testKey(), network?: string) {
  const before = mails.length;
  const started = await post(
    "/v1/sign-in/email",
    { registration: registration(key), email },
    undefined,
    network,
  );
  await settled();
  expect(mails.length - before).toBeLessThanOrEqual(1);
  const mail = mails.length > before ? mails.at(-1) : undefined;
  const code = /Your code is (\d{4} \d{4})/.exec(mail?.text ?? "")?.[1] ?? "";
  return { started, mail, code, key };
}
const types = (asked: Awaited<ReturnType<typeof asks>>) =>
  post(
    "/v1/sign-in/complete",
    { requestId: asked.started.requestId, code: asked.code === "" ? "12345678" : asked.code },
    asked.key,
  );
async function signsUp(email: string, network?: string): Promise<string> {
  const asked = await asks(email, testKey(), network);
  if (asked.code === "") return asked.mail === undefined ? "nothing" : "waits";
  return (await types(asked)).status;
}

describe("sign-up", () => {
  test("is closed until somebody opens it, and stays so on a new server", async () => {
    start();
    expect(admin("sign-up").message).toContain("closed");
    expect(await signsUp("new@example.org")).toBe("nothing");
    expect(admin("waiting").message).toBe("Nobody waits.");
    expect(admin("people").message).toBe(ME);

    admin("sign-up", "open");
    const copy = join(folder, "copy.sqlite");
    admin("backup", copy);
    admin("restore", copy);
    expect(admin("sign-up").message).toContain("closed");
  });

  test("open, makes an account when the code is typed and not before", async () => {
    start();
    admin("sign-up", "open");
    const asked = await asks("New@Example.org");
    expect(asked.mail?.to).toBe("new@example.org");
    expect(asked.mail?.text).toContain("makes an account");
    expect(admin("people").message).toBe(ME);
    const wrong = await post(
      "/v1/sign-in/complete",
      {
        requestId: asked.started.requestId,
        code: asked.code === "00000000" ? "11111111" : "00000000",
      },
      asked.key,
    );
    expect(wrong.kind).toBe("code-refused");
    expect(admin("people").message).toBe(ME);
    expect((await types(asked)).status).toBe("signed-in");
    expect(admin("people").message).toBe(`${ME}\nnew@example.org`);
    // From here on it signs in as any listed address does.
    expect((await asks("new@example.org")).mail?.text).not.toContain("makes an account");
  });

  test("answers a listed, an unlisted and a blocked address the same, whatever it is set to", async () => {
    start();
    admin("block", "kept-out@example.org");
    for (const mode of ["closed", "waiting", "open"]) {
      admin("sign-up", mode);
      const answers = [];
      for (const email of [ME, "new@example.org", "kept-out@example.org"]) {
        const { started } = await asks(email);
        answers.push({ ...started, requestId: "" });
      }
      expect(answers[1]).toEqual(answers[0]);
      expect(answers[2]).toEqual(answers[0]);
    }
  });

  test("with a waiting list, tells an address once and lets it in when somebody says so", async () => {
    start();
    admin("sign-up", "waiting");
    const asked = await asks("new@example.org");
    expect(asked.mail?.subject).toContain("waiting list");
    expect((await types(asked)).kind).toBe("code-refused");
    expect((await asks("new@example.org")).mail).toBeUndefined();
    expect(admin("waiting").message).toBe("2026-12-26  new@example.org");
    const before = mails.length;
    admin("add", "new@example.org");
    expect(admin("waiting").message).toBe("Nobody waits.");
    // The service notices what a command did within a second, and says so once.
    await new Promise((resolve) => setTimeout(resolve, 1_300));
    expect(mails.slice(before).map(({ subject, to }) => [to, subject])).toEqual([
      ["new@example.org", "You can sign in to Octant Connect"],
    ]);
    expect(await signsUp("new@example.org")).toBe("signed-in");
  });

  test("forgets an address that waited 90 days", async () => {
    start();
    admin("sign-up", "waiting");
    await asks("new@example.org");
    now += 89 * DAY;
    onStore((store) => store.admissions.sweep());
    expect(onStore((store) => store.admissions.isWaiting("new@example.org"))).toBe(true);
    now += 2 * DAY;
    onStore((store) => store.admissions.sweep());
    expect(onStore((store) => store.admissions.isWaiting("new@example.org"))).toBe(false);
  });

  test("lets in so many a day, and then writes them on the waiting list", async () => {
    start();
    admin("sign-up", "open");
    admin("sign-up-per-day", "3");
    expect(await signsUp("one@a.example")).toBe("signed-in");
    expect(await signsUp("two@b.example")).toBe("signed-in");
    // A place is held for a code that is not typed yet.
    const third = await asks("three@c.example");
    expect(third.code).not.toBe("");
    expect(await signsUp("four@d.example")).toBe("waits");
    expect((await types(third)).status).toBe("signed-in");
    now += DAY + HOUR;
    expect(await signsUp("four@d.example")).toBe("signed-in");
    expect(admin("waiting").message).toBe("Nobody waits.");
  });

  test("gives a place back when its code ends unused", async () => {
    start();
    admin("sign-up", "open");
    admin("sign-up-per-day", "1");
    const asked = await asks("one@a.example");
    now += 11 * 60_000;
    expect((await types(asked)).kind).toBe("code-refused");
    expect(await signsUp("two@b.example")).toBe("signed-in");
  });

  test("gives one mail domain at most half of a day's places", async () => {
    start();
    admin("sign-up", "open");
    admin("sign-up-per-day", "4");
    expect(await signsUp("one@many.example")).toBe("signed-in");
    expect(await signsUp("two@many.example")).toBe("signed-in");
    expect(await signsUp("three@under.many.example")).toBe("waits");
    const dotted = await asks("four@many.example.");
    expect(dotted.started.kind).toBe("invalid");
    expect(await signsUp("one@other.example")).toBe("signed-in");
  });

  test("stops at the number of people there may be", async () => {
    start();
    admin("sign-up", "open");
    admin("most-people", "2");
    expect(await signsUp("one@a.example")).toBe("signed-in");
    expect(await signsUp("two@b.example")).toBe("waits");
    // Whoever runs it may still add one by hand.
    expect(admin("add", "three@c.example").code).toBe(0);
  });

  test("mails strangers' addresses little: for one network, for one address and in all", async () => {
    start();
    admin("sign-up", "open");
    const sent = async (count: number, email: (index: number) => string, network?: string) => {
      const before = mails.length;
      for (let index = 0; index < count; index += 1) {
        await asks(email(index), testKey(), network);
      }
      return mails.length - before;
    };
    expect(
      await sent(8, (index) => `n${String(index)}@a${String(index)}.example`, "198.51.100.7"),
    ).toBe(8);
    expect(
      await sent(8, (index) => `o${String(index)}@a${String(index)}.example`, "198.51.100.7"),
    ).toBe(2);
    // A listed address on that network still gets its code.
    expect((await asks(ME, testKey(), "198.51.100.7")).code).not.toBe("");
    expect(await sent(5, () => "same@b.example")).toBe(3);
    // Spellings of one mailbox are one mailbox.
    const spellings = ["v.ictim@gmail.com", "victim+1@gmail.com", "vic.tim+2@googlemail.com"];
    expect(await sent(3, (index) => spellings[index] ?? "")).toBe(3);
    expect(await sent(1, () => "victim@gmail.com")).toBe(0);
    admin("sign-up-per-day", "3");
    now += DAY + HOUR;
    // Four for each place, and one for the address that is listed.
    expect(await sent(20, (index) => `m${String(index)}@c${String(index)}.example`)).toBe(13);
  });

  test("leaves nothing to tell a listed or blocked address from a new one by", async () => {
    // What a stranger's own addresses get after one of the three was asked for.
    const after = async (email: string, mode: string, own: number) => {
      service?.stop();
      service = undefined;
      rmSync(folder, { recursive: true, force: true });
      folder = "";
      mails = [];
      start();
      admin("add", "listed@many.example");
      admin("block", "blocked@many.example");
      admin("sign-up", mode);
      admin("sign-up-per-day", "4");
      await asks(email, testKey(), "198.51.100.7");
      const got: string[] = [];
      for (let index = 0; index < own; index += 1) {
        const site = index < 3 ? "many" : `own${String(index)}`;
        const { code, mail } = await asks(
          `o${String(index)}@${site}.example`,
          testKey(),
          "198.51.100.7",
        );
        got.push(code !== "" ? "code" : mail === undefined ? "nothing" : "waits");
      }
      return got;
    };
    for (const mode of ["waiting", "open"]) {
      const fresh = await after("fresh@many.example", mode, 11);
      expect(fresh.at(-1)).toBe("nothing");
      expect(fresh).toContain("waits");
      expect(await after("listed@many.example", mode, 11)).toEqual(fresh);
      expect(await after("blocked@many.example", mode, 11)).toEqual(fresh);
    }
  });

  test("answers a wrong proof the same for a request a flood ended", async () => {
    start();
    const asked = await asks(ME);
    const gone = { ...asked, started: { requestId: crypto.randomUUID() } };
    for (const each of [asked, gone]) {
      expect((await types({ ...each, key: testKey() })).kind).toBe("code-refused");
    }
    const late = async (requestId: string) => {
      const body = JSON.stringify({ requestId, code: "12345678" });
      const path = "/v1/sign-in/complete";
      const address = service?.address ?? "";
      const at = now - 4 * 60_000;
      const proof = proofFor(asked.key, { method: "POST", path, body }, { address, at });
      const response = await fetch(`${address}${path}`, {
        method: "POST",
        headers: { "octant-connect-proof": proof },
        body,
      });
      return ((await response.json()) as { kind: string }).kind;
    };
    expect(await late(asked.started.requestId)).toBe("clock-differs");
    expect(await late(gone.started.requestId)).toBe("clock-differs");
  });

  test("takes no address that would show as something else to whoever runs it", async () => {
    start();
    admin("sign-up", "waiting");
    for (const hidden of ["\u001b[2J", "\u202e", "\u200b", "\u0007"]) {
      const { started } = await asks(`x${hidden}y@example.org`);
      expect(started.kind).toBe("invalid");
      expect(admin("add", `x${hidden}y@example.org`).code).toBe(2);
    }
    expect(admin("waiting").message).toBe("Nobody waits.");
  });

  test("closed and opened again, an earlier code makes nobody an account", async () => {
    start();
    admin("sign-up", "open");
    const asked = await asks("new@example.org");
    // At once, so the service itself never sees it closed.
    admin("sign-up", "closed");
    admin("sign-up", "open");
    expect((await types(asked)).kind).toBe("code-refused");
    expect(admin("people").message).toBe(ME);
    expect(await signsUp("new@example.org")).toBe("signed-in");
  });

  test("closed while a code is on its way, that code makes nobody an account", async () => {
    start();
    admin("sign-up", "open");
    const asked = await asks("new@example.org");
    admin("sign-up", "closed");
    expect((await types(asked)).kind).toBe("code-refused");
    expect(admin("people").message).toBe(ME);
  });

  test("a flood of strangers ends no sign-up that has its place", async () => {
    start();
    admin("sign-up", "open");
    const asked = await asks("new@example.org");
    onStore((store) => expect(store.admissions.rules().mode).toBe("open"));
    admin("sign-up-per-day", "1");
    for (let index = 0; index < 300; index += 1) {
      await post("/v1/sign-in/email", {
        registration: registration(asked.key),
        email: `f${String(index)}@flood.example`,
      });
    }
    await settled();
    expect((await types(asked)).status).toBe("signed-in");
  });
});

describe("a blocked address", () => {
  test("is signed out, off the list, and gets no mail however open it is", async () => {
    start();
    admin("sign-up", "open");
    const asked = await asks("bad@example.org");
    expect((await types(asked)).status).toBe("signed-in");
    expect(admin("block", "bad@example.org").code).toBe(0);
    expect((await post("/v1/account/sign-out", { kind: "all" }, asked.key)).kind).toBe(
      "not-signed-in",
    );
    expect(await signsUp("bad@example.org")).toBe("nothing");
    expect(admin("block", "bad@example.org").code).toBe(1);
    expect(admin("unblock", "bad@example.org").code).toBe(0);
    expect(await signsUp("bad@example.org")).toBe("signed-in");
  });

  test("stays blocked after a backup from before is put back", async () => {
    start();
    admin("add", "bad@example.org");
    const copy = join(folder, "copy.sqlite");
    admin("backup", copy);
    admin("block", "bad@example.org");
    expect(admin("restore", copy).code).toBe(0);
    expect(admin("people").message).toBe(ME);
    admin("sign-up", "open");
    expect(await signsUp("bad@example.org")).toBe("nothing");
  });
});

test("a backup from before any of this is put back as it was", () => {
  start();
  const copy = join(folder, "old.sqlite");
  admin("backup", copy);
  const old = new Database(copy);
  for (const table of [
    "signed_up",
    "waiting_addresses",
    "blocked_addresses",
    "operator_passkeys",
    "operator_authenticator",
    "operator_log",
  ]) {
    old.exec(`DROP TABLE ${table}`);
  }
  old.close();
  admin("add", "later@example.org");
  expect(admin("restore", copy).code).toBe(0);
  expect(admin("people").message).toBe(ME);
});
