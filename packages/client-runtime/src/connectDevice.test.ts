import { createHash, createPublicKey, verify } from "node:crypto";
import {
  CONNECT_PROOF_HEADER,
  CONNECT_ROUTES,
  type ConnectAbout,
} from "@octant/contracts/octant-connect";
import { CONNECT_CIRCLE_ROUTES } from "@octant/contracts/octant-connect-circle";
import { decodeUserEmailAddress } from "@octant/contracts/user-profile";
import { connectProofPayload, parseConnectProof } from "@octant/domain/octant-connect-policy";
import { describe, expect, it } from "vitest";
import { ConnectDevice } from "./connectDevice";
import { createInMemoryExpoSecureStringStorage } from "./expoSecureDeviceKeyStore";

const ADDRESS = "https://connect.example.com";
const EMAIL = decodeUserEmailAddress("ada@example.com");
const REQUEST = "b2a5cb44-7a55-4d1d-9a30-1d8f0f9d5c22";
const ENTRY = "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a11";
const NOW = Date.parse("2026-12-22T09:00:00.000Z");
const about = {
  service: "octant-connect",
  wireVersion: 1,
  address: ADDRESS,
  email: true,
  provider: { name: "Google" },
} as ConnectAbout;

type Answer = object | "offline";

/** A phone, the service it asks and what that service was asked. */
function phone(answers: Readonly<Record<string, Answer>> = {}) {
  const asked: Array<{ readonly path: string; readonly body: string; readonly proof?: string }> =
    [];
  const said: Record<string, Answer> = {
    [CONNECT_ROUTES.about]: about,
    [CONNECT_ROUTES.signInEmail]: {
      status: "started",
      requestId: REQUEST,
      expiresAt: new Date(NOW + 600_000).toISOString(),
      delivery: "mail",
    },
    [CONNECT_ROUTES.signInComplete]: { status: "signed-in", entryId: ENTRY, email: EMAIL },
    [CONNECT_ROUTES.signOut]: { status: "done" },
    [CONNECT_CIRCLE_ROUTES.circle]: { status: "ok", entries: [], joins: [], members: [] },
    ...answers,
  };
  const storage = createInMemoryExpoSecureStringStorage();
  let locked = false;
  let unreadable = false;
  let now = NOW;
  const open = () =>
    new ConnectDevice({
      storage: {
        ...storage,
        getItem: async (key) => {
          if (unreadable) throw new Error("The phone is locked.");
          return await storage.getItem(key);
        },
        setItem: async (key, value) => {
          if (locked) throw new Error("The phone is locked.");
          await storage.setItem(key, value);
        },
      },
      name: () => "iPhone" as never,
      platform: "ios",
      now: () => now,
      fetch: async (url, init) => {
        const path = url.slice(ADDRESS.length);
        const proof = (init.headers as Record<string, string>)[CONNECT_PROOF_HEADER];
        asked.push({
          path,
          body: typeof init.body === "string" ? init.body : "",
          ...(proof === undefined ? {} : { proof }),
        });
        const answer = said[path];
        if (answer === undefined || answer === "offline") throw new TypeError("offline");
        return Response.json(answer);
      },
    });
  return {
    device: open(),
    /** The app opened again: the lock took everything but protected storage. */
    open,
    lockStorage: () => {
      locked = true;
    },
    loseStorage: () => {
      unreadable = true;
    },
    kept: () => storage.getItem("octant.connect.device.v1"),
    asked,
    say: (path: string, answer: Answer) => {
      said[path] = answer;
    },
    later: (ms: number) => {
      now += ms;
    },
  };
}

const refusal = (kind: string) => ({ status: "refused", kind });

describe("a phone signing in to Octant Connect", () => {
  it("keeps a sign-in that waits for its code while the app is locked, and finishes it", async () => {
    const app = phone();
    expect(await app.device.askEmailCode(about, EMAIL)).toBeUndefined();
    const reopened = app.open();
    expect((await reopened.status()).signIn).toMatchObject({
      address: ADDRESS,
      requestId: REQUEST,
      via: { kind: "email", email: EMAIL, delivery: "mail" },
    });
    expect(await reopened.enterCode("1234 5678")).toBeUndefined();
    expect(await reopened.status()).toEqual({
      signedIn: {
        address: ADDRESS,
        email: EMAIL,
        entryId: ENTRY,
        ended: false,
        standing: { kind: "unknown" },
      },
    });
  });

  it("registers as a device and signs the code with the key it registered", async () => {
    const app = phone();
    await app.device.askEmailCode(about, EMAIL);
    await app.device.enterCode("12345678");
    const [started, completed] = app.asked;
    const { registration } = JSON.parse(started?.body ?? "");
    expect(registration).toMatchObject({ name: "iPhone", platform: "ios", role: "device" });
    expect(started?.proof).toBeUndefined();
    const proof = parseConnectProof(completed?.proof);
    if (proof === undefined || completed === undefined) throw new Error("No proof was sent.");
    const spki = Buffer.from(registration.publicKey, "base64url");
    expect(proof.keyFingerprint).toBe(createHash("sha256").update(spki).digest("hex"));
    const payload = connectProofPayload({
      address: ADDRESS,
      method: "POST",
      path: CONNECT_ROUTES.signInComplete,
      bodyDigest: createHash("sha256").update(completed.body).digest("base64url"),
      at: proof.at,
      nonce: proof.nonce,
    });
    const key = createPublicKey({ key: spki, format: "der", type: "spki" });
    expect(
      verify(
        "sha256",
        Buffer.from(payload),
        { key, dsaEncoding: "ieee-p1363" },
        Buffer.from(proof.signature, "base64url"),
      ),
    ).toBe(true);
  });

  it("counts the tries of a mailed code, and none for the longer code a server prints", async () => {
    const app = phone({ [CONNECT_ROUTES.signInComplete]: refusal("code-refused") });
    await app.device.askEmailCode(about, EMAIL);
    expect(await app.device.enterCode("00000000")).toBe("code-refused");
    expect((await app.device.status()).signIn?.triesLeft).toBe(4);
    expect(await app.device.enterCode("ABCD-EFGH-JKLM-NPQR")).toBe("code-refused");
    expect((await app.device.status()).signIn?.triesLeft).toBe(4);
  });

  it("stops waiting once the code would be late", async () => {
    const app = phone();
    await app.device.askEmailCode(about, EMAIL);
    app.later(600_000);
    expect(await app.device.status()).toEqual({});
    expect(await app.device.enterCode("12345678")).toBe("no-sign-in");
    // Nor does the key made for it stay behind.
    expect(await app.kept()).toBeNull();
  });

  it("does not call a phone signed out when it cannot read what it keeps", async () => {
    const app = phone();
    app.loseStorage();
    expect(await app.device.status()).toEqual({ problem: "no-key-storage" });
  });

  it("opens no provider page that is not the service's own", async () => {
    const started = (openUrl: string) => ({
      status: "started",
      requestId: REQUEST,
      expiresAt: new Date(NOW + 600_000).toISOString(),
      openUrl,
    });
    const app = phone({
      [CONNECT_ROUTES.signInProvider]: started("https://connect.example.com.evil.example/x"),
    });
    expect(await app.device.askProvider(about)).toBe("not-connect");
    app.say(CONNECT_ROUTES.signInProvider, started(`${ADDRESS}/sign-in/provider/x`));
    expect(await app.device.askProvider(about)).toBeUndefined();
    expect((await app.device.status()).signIn?.via).toMatchObject({ kind: "provider" });
  });

  it("refuses a service that was set up with another address", async () => {
    const app = phone({
      [CONNECT_ROUTES.about]: { ...about, address: "https://other.example.com" },
    });
    expect(await app.device.look(ADDRESS)).toEqual(refusal("other-address"));
  });

  it("says so when the phone cannot keep the key, and is then signed in to nothing", async () => {
    const app = phone();
    app.lockStorage();
    expect(await app.device.askEmailCode(about, EMAIL)).toBe("no-key-storage");
    expect(await app.device.status()).toEqual({});
  });
});

describe("a phone signed in to Octant Connect", () => {
  async function signedIn() {
    const app = phone();
    await app.device.askEmailCode(about, EMAIL);
    await app.device.enterCode("12345678");
    app.asked.length = 0;
    return app;
  }
  const request = {
    hostId: "11111111-1111-4111-8111-111111111111",
    identityFingerprint: "a".repeat(64),
    pairingKeyFingerprint: "b".repeat(64),
  } as never;

  it("signs the start of a connection, for its own service alone", async () => {
    const app = await signedIn();
    const opening = await app.device.open(request);
    expect(opening?.address).toBe(ADDRESS);
    const hello = JSON.parse(opening?.hello ?? "");
    expect(JSON.parse(hello.body)).toEqual(request);
    expect(parseConnectProof(hello.proof)).toBeDefined();
    expect(app.asked).toEqual([]);
  });

  it("forgets its key at once when it signs out, and says when the service did not hear", async () => {
    const app = await signedIn();
    app.say(CONNECT_ROUTES.signOut, "offline");
    expect(await app.device.signOut()).toBe("unreachable");
    expect(await app.device.status()).toEqual({});
    expect(await app.device.open(request)).toBeUndefined();
  });

  it("asks an address that is away once, and signs out at a service older than the circle", async () => {
    const away = await signedIn();
    away.say(CONNECT_CIRCLE_ROUTES.circle, "offline");
    expect(await away.device.signOut()).toBe("unreachable");
    expect(away.asked.map(({ path }) => path)).toEqual([CONNECT_CIRCLE_ROUTES.circle]);
    const older = await signedIn();
    older.say(CONNECT_CIRCLE_ROUTES.circle, refusal("not-found"));
    expect(await older.device.signOut()).toBeUndefined();
    expect(older.asked.at(-1)?.path).toBe(CONNECT_ROUTES.signOut);
  });

  it("says when it is signed out and the computers still accept it", async () => {
    const app = await signedIn();
    app.say(CONNECT_CIRCLE_ROUTES.circle, refusal("unavailable"));
    expect(await app.device.signOut()).toBe("unavailable");
    expect(app.asked.at(-1)?.path).toBe(CONNECT_ROUTES.signOut);
    expect(await app.device.status()).toEqual({});
  });

  it("opens nothing after the service ended the sign-in, and keeps the address to sign in again", async () => {
    const app = await signedIn();
    app.say(CONNECT_ROUTES.account, refusal("not-signed-in"));
    expect(await app.device.account()).toEqual(refusal("not-signed-in"));
    expect((await app.open().status()).signedIn).toMatchObject({ address: ADDRESS, ended: true });
    expect(await app.device.open(request)).toBeUndefined();
  });

  it("signs the sign-in it replaces out", async () => {
    const app = await signedIn();
    const other = "44444444-4444-4444-8444-444444444444";
    app.say(CONNECT_ROUTES.signInComplete, { status: "signed-in", entryId: other, email: EMAIL });
    await app.device.askEmailCode(about, EMAIL);
    await app.device.enterCode("12345678");
    expect((await app.device.status()).signedIn?.entryId).toBe(other);
    expect(app.asked.at(-1)).toMatchObject({
      path: CONNECT_ROUTES.signOut,
      body: JSON.stringify({ kind: "one", entryId: ENTRY }),
    });
  });
});
