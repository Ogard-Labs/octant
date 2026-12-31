import { createHash, createHmac } from "node:crypto";
import { afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";

// Password and owner-secret hashing is intentionally slow, and the password
// tests pay several of those hashes each; slow CI runners pass bun's 5 s
// default test timeout because of that, not because anything is wrong.
setDefaultTimeout(30_000);
import * as fs from "node:fs";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CANVAS_PUBLIC_SHARE_MAX_DOCUMENT_BYTES,
  CANVAS_SHARE_SCHEMA_VERSION,
  decodeCanvasPublicShareDocument,
  defaultWorkspaceFrameTheme,
} from "./shareKit.ts";
import { VIEWER_CSS } from "./viewerStyles.ts";
import { readShareConfig, type ShareConfig } from "./config.ts";
import { RateLimiter, clientAddress } from "./rateLimit.ts";
import { startShareService, type ShareService } from "./server.ts";
import { CANVAS_SCHEMA_VERSION, decodeCanvasBlock } from "@octant/contracts/canvas";
import { CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION } from "@octant/contracts/canvas-share";
import { canvasLookDesignSystem } from "@octant/domain/canvas-looks";
import { buildCanvasPublicShareDocument } from "@octant/domain/canvas-share-policy";
import {
  CONNECT_SHARE_END_PATH,
  type ConnectShareLimits,
  connectShareEndPayload,
  connectSharePassPayload,
  formatConnectSharePass,
} from "@octant/domain/octant-connect-policy";
import { renderDesignFramePage } from "./frames.ts";
import { ShareStore } from "./store.ts";
import { runTakedown } from "./takedown.ts";

const DAY_MS = 86_400_000;
const START = Date.parse("2026-10-21T00:00:00.000Z");

let service: ShareService | undefined;
let config: ShareConfig;
let dataDir = "";
let now = START;

afterEach(() => {
  service?.stop();
  service = undefined;
  if (dataDir !== "") rmSync(dataDir, { recursive: true, force: true });
  dataDir = "";
  now = START;
});

function start(overrides: Partial<ShareConfig> = {}): ShareService {
  dataDir = mkdtempSync(join(tmpdir(), "octant-share-"));
  config = {
    host: "127.0.0.1",
    port: 0,
    usercontentPort: 0,
    publicOrigin: undefined,
    usercontentOrigin: undefined,
    dataDir,
    maxDocumentBytes: CANVAS_PUBLIC_SHARE_MAX_DOCUMENT_BYTES,
    maxTotalBytes: 1_000_000_000,
    abuseContact: undefined,
    trustProxy: false,
    operatorPort: 0,
    operatorToken: undefined,
    ...overrides,
  };
  service = startShareService(config, { clock: () => now });
  return service;
}

const heading = { blockId: "intro", schemaVersion: 1, kind: "heading", level: 1, text: "Intro" };
const prose = (text: string) => ({
  blockId: "prose",
  schemaVersion: 1,
  kind: "rich-text",
  text,
});
const design = (extra: Record<string, unknown> = {}) => ({
  blockId: "landing",
  schemaVersion: 1,
  kind: "design",
  title: "Landing",
  size: "desktop",
  frames: [{ frameId: "home", title: "Home", html: "<h1>Hello</h1>" }],
  ...extra,
});

function documentWith(blocks: ReadonlyArray<unknown>, title = "Quarterly plan") {
  return {
    schemaVersion: 1,
    kind: "canvas-public-share-document",
    shareSchemaVersion: CANVAS_SHARE_SCHEMA_VERSION,
    title,
    summary: "A short summary of the plan",
    publishedAt: "2026-10-21T00:00:00.000Z",
    blocks,
  };
}

function createBody(blocks: ReadonlyArray<unknown> = [heading, prose("Hello there")], extra = {}) {
  return {
    schemaVersion: 1,
    kind: "canvas-public-share-create",
    document: documentWith(blocks),
    expiry: { kind: "days", days: 30 },
    ...extra,
  };
}

interface Created {
  readonly shareId: string;
  readonly url: string;
  readonly ownerSecret: string;
  readonly expiresAt: string | null;
}

async function create(body: unknown = createBody()): Promise<Created> {
  const response = await fetch(`${service?.publicUrl}/api/v1/shares`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  const answer: unknown = await response.json();
  // A refused share fails with its refusal beside the status, so a fixture
  // the service turns away says how.
  expect({ status: response.status, answer }).toMatchObject({ status: 201 });
  return answer as Created;
}

const owner = (secret: string) => ({ authorization: `Bearer ${secret}` });

const CONNECT_PASS_KEY = "k".repeat(43);
const BESIDE_CONNECT = { connectPassKey: CONNECT_PASS_KEY };

/** Stops it and starts it again on what it left. */
function restart(): void {
  service?.stop();
  service = startShareService(config, { clock: () => now });
}

/** A link whose id comes from its owner secret, which is the only kind published beside Connect. */
function ownedCreate(letter: string, expiry: object = { kind: "days", days: 30 }) {
  const ownerSecret = letter.repeat(43);
  const shareId = createHash("sha256")
    .update("octant-canvas-public-share-id-v1\0" + ownerSecret)
    .digest()
    .subarray(0, 16)
    .toString("base64url");
  const kind = "canvas-public-share-owned-create";
  return { ...createBody(undefined, { kind, expiry }), shareId, ownerSecret };
}
function passFor(shareId: string, limits?: ConnectShareLimits): Record<string, string> {
  const pass = {
    shareId,
    expiresAt: now + 60_000,
    ...(limits === undefined ? {} : { limits }),
  };
  const signature = createHmac("sha256", CONNECT_PASS_KEY)
    .update(connectSharePassPayload({ ...pass, shareOrigin: service?.publicUrl ?? "" }))
    .digest("base64url");
  return { "octant-connect-pass": formatConnectSharePass(pass, signature) };
}
const publish = (body: ReturnType<typeof ownedCreate>, limits?: ConnectShareLimits) =>
  fetch(`${service?.publicUrl}/api/v1/shares`, {
    method: "POST",
    headers: passFor(body.shareId, limits),
    body: JSON.stringify(body),
  });
const update = (
  { ownerSecret, shareId }: ReturnType<typeof ownedCreate>,
  expiry: object,
  limits?: ConnectShareLimits,
  passIsFor = shareId,
) =>
  fetch(`${service?.publicUrl}/api/v1/shares/${shareId}`, {
    method: "PUT",
    headers: {
      ...owner(ownerSecret),
      ...(limits === undefined ? {} : passFor(passIsFor, limits)),
    },
    body: JSON.stringify({
      schemaVersion: 1,
      kind: "canvas-public-share-update",
      document: documentWith([heading], "Updated"),
      expiry,
    }),
  });

const OPERATOR_TOKEN = "t".repeat(40);
/** What the operator's shell holds to reach the running service's operator listener. */
function operatorEnv(): Record<string, string> {
  const port = new URL(service?.operatorUrl ?? "http://127.0.0.1:0").port;
  return { OCTANT_SHARE_OPERATOR_TOKEN: OPERATOR_TOKEN, OCTANT_SHARE_OPERATOR_PORT: port };
}

describe("share service", () => {
  test("mints a 22-character URL-safe id from 16 bytes and a 43-character owner secret", async () => {
    start();
    const created = await create();
    expect(created.shareId).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(Buffer.from(created.shareId, "base64url")).toHaveLength(16);
    expect(created.ownerSecret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(created.url).toBe(`${service?.publicUrl}/s/${created.shareId}`);
    expect(created.expiresAt).toBe(new Date(START + 30 * DAY_MS).toISOString());
  });

  test("shows a choice as its options with no control to answer it", async () => {
    start();
    const created = await create(
      createBody([
        {
          blockId: "pick",
          schemaVersion: 27,
          kind: "choice",
          prompt: "Which rollout?",
          questions: [
            {
              id: "rollout",
              prompt: "Rollout",
              selection: "single",
              options: [
                { id: "staged", label: "Staged", description: "Ten percent a day" },
                { id: "all", label: "<b>All</b> at once" },
              ],
            },
          ],
        },
      ]),
    );
    const page = await (await fetch(created.url)).text();
    expect(page).toContain("Which rollout?");
    expect(page).toContain("<strong>Staged</strong> Ten percent a day");
    expect(page).toContain("&lt;b&gt;All&lt;/b&gt; at once");
    expect(page).toContain("Answers are sent from the artifact in Octant, not from this page.");
    // The page's own report form sits in the footer; the choice offers none.
    const block = page.slice(page.indexOf('<section class="block block-choice"'));
    expect(block.slice(0, block.indexOf("</section>"))).not.toMatch(
      /<(form|button|input|textarea)\b/i,
    );
  });

  test("shows a decision form's sections above their questions, still with no control", async () => {
    start();
    const created = await create(
      createBody([
        {
          blockId: "decisions",
          schemaVersion: 29,
          kind: "choice",
          prompt: "Decisions",
          questions: [
            {
              id: "who",
              prompt: "Who may set it?",
              selection: "single",
              options: [{ id: "any", label: "Any device" }],
            },
          ],
          sections: [
            { id: "access", title: "Full access", intro: "Who and how far", questionIds: ["who"] },
          ],
        },
      ]),
    );
    const page = await (await fetch(created.url)).text();
    const block = page.slice(page.indexOf('<section class="block block-choice"'));
    const html = block.slice(0, block.indexOf("</section>"));
    expect(html.indexOf("Full access")).toBeLessThan(html.indexOf("Who may set it?"));
    expect(html).toContain("Who and how far");
    expect(html).not.toMatch(/<(form|button|input|textarea)\b/i);
  });

  test("durably cancels its exact owned id before a slow create completes and refuses replay", async () => {
    start();
    const ownerSecret = "k".repeat(43);
    const shareId = createHash("sha256")
      .update("octant-canvas-public-share-id-v1\0" + ownerSecret)
      .digest()
      .subarray(0, 16)
      .toString("base64url");
    const body = {
      ...createBody(undefined, { password: "fixture-password" }),
      kind: "canvas-public-share-owned-create",
      shareId,
      ownerSecret,
    };
    let enter = () => {},
      release = () => {};
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const hashing = spyOn(Bun.password, "hash").mockImplementation(async () => {
      enter();
      await gate;
      return "fixture-hash";
    });
    let creating: Promise<Response> | undefined;
    try {
      creating = fetch(`${service?.publicUrl}/api/v1/shares`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      await entered;
      const wrong = await fetch(`${service?.publicUrl}/api/v1/shares/${shareId}`, {
        method: "DELETE",
        headers: owner("z".repeat(43)),
      });
      expect(wrong.status).toBe(403);
      expect(readdirSync(join(dataDir, "tombstones"))).toHaveLength(0);
      const unrelated = await fetch(`${service?.publicUrl}/api/v1/shares/${"Z".repeat(22)}`, {
        method: "DELETE",
        headers: owner(ownerSecret),
      });
      expect(unrelated.status).toBe(403);
      expect(readdirSync(join(dataDir, "tombstones"))).toHaveLength(0);
      const cancelled = await fetch(`${service?.publicUrl}/api/v1/shares/${shareId}`, {
        method: "DELETE",
        headers: owner(ownerSecret),
      });
      release();
      const created = await creating;
      const viewed = await fetch(`${service?.publicUrl}/s/${shareId}`);
      expect({
        cancelled: cancelled.status,
        created: created.status,
        viewed: viewed.status,
      }).toEqual({ cancelled: 200, created: 410, viewed: 410 });
      const persisted = readFileSync(join(dataDir, "tombstones", `${shareId}.json`), "utf8");
      expect(persisted).not.toContain(ownerSecret);
      const config = readShareConfig({
        OCTANT_SHARE_DATA_DIR: dataDir,
        OCTANT_SHARE_HOST: "127.0.0.1",
        OCTANT_SHARE_PORT: "0",
        OCTANT_SHARE_USERCONTENT_PORT: "0",
      });
      if (config.status !== "ok") throw new Error("Fixture configuration refused.");
      service?.stop();
      service = startShareService(config.config, { clock: () => now });
      const replay = await fetch(`${service.publicUrl}/api/v1/shares`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      expect(replay.status).toBe(410);
      expect(
        (
          await fetch(`${service.publicUrl}/api/v1/shares/${shareId}`, {
            method: "DELETE",
            headers: owner(ownerSecret),
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await fetch(`${service.publicUrl}/api/v1/shares/${shareId}`, {
            method: "DELETE",
            headers: owner("z".repeat(43)),
          })
        ).status,
      ).toBe(403);
      expect(readdirSync(join(dataDir, "shares"))).toHaveLength(0);
    } finally {
      release();
      try {
        await creating;
      } finally {
        hashing.mockRestore();
      }
    }
  });

  test("beside Octant Connect, creates a link only with a pass for that link", async () => {
    const connectPassKey = "k".repeat(43);
    start({ connectPassKey });
    const ownerSecret = "p".repeat(43);
    const shareId = createHash("sha256")
      .update("octant-canvas-public-share-id-v1\0" + ownerSecret)
      .digest()
      .subarray(0, 16)
      .toString("base64url");
    const owned = createBody(undefined, {
      kind: "canvas-public-share-owned-create",
      shareId,
      ownerSecret,
    });
    const passFor = (id: string, expiresAt = now + 60_000, origin = service?.publicUrl ?? "") =>
      formatConnectSharePass(
        { shareId: id, expiresAt },
        createHmac("sha256", connectPassKey)
          .update(connectSharePassPayload({ shareId: id, shareOrigin: origin, expiresAt }))
          .digest("base64url"),
      );
    const send = async (body: unknown, pass?: string) =>
      await fetch(`${service?.publicUrl}/api/v1/shares`, {
        method: "POST",
        headers: pass === undefined ? {} : { "octant-connect-pass": pass },
        body: JSON.stringify(body),
      });
    for (const [body, pass] of [
      [owned, undefined],
      [owned, "made-up"],
      [owned, passFor("s".repeat(22))],
      [owned, passFor(shareId, now)],
      [owned, passFor(shareId, now + 3_600_000)],
      [owned, passFor(shareId, undefined, "https://other.example.com")],
      [createBody(), passFor(shareId)],
    ] as const) {
      expect((await send(body, pass)).status).toBe(403);
    }
    expect((await send(owned, passFor(shareId))).status).toBe(201);
    // Changing and ending a link stay with whoever holds its owner secret.
    const revoked = await fetch(`${service?.publicUrl}/api/v1/shares/${shareId}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${ownerSecret}` },
    });
    expect(revoked.status).toBe(200);
  });

  test("beside Octant Connect, an account has only so many live links at once", async () => {
    start(BESIDE_CONNECT);
    const [mine, theirs] = [
      { mark: "m".repeat(43), mostLinks: 2, mostDays: Infinity },
      { mark: "t".repeat(43), mostLinks: 1, mostDays: Infinity },
    ];
    const month = ownedCreate("a");
    expect((await publish(month, mine)).status).toBe(201);
    expect((await publish(ownedCreate("b", { kind: "days", days: 1 }), mine)).status).toBe(201);
    const third = ownedCreate("c");
    const full = await publish(third, mine);
    expect([full.status, full.headers.get("octant-share-most-links")]).toEqual([403, "2"]);
    // A host from before reads this one too, as a link that was refused.
    expect(await full.json()).toMatchObject({
      kind: "canvas-public-share-refused",
      code: "unauthorized",
    });
    expect((await fetch(`${service?.publicUrl}/s/${third.shareId}`)).status).toBe(404);
    // What there is can still be sent again, changed and read, and others are not held up.
    expect((await publish(month, mine)).status).toBe(201);
    expect((await update(month, { kind: "days", days: 60 }, mine)).status).toBe(200);
    expect((await publish(ownedCreate("d"), theirs)).status).toBe(201);
    // One from a service that set no limits counts for nobody.
    expect((await publish(ownedCreate("e"))).status).toBe(201);

    // It counts the same after a start, and one that ended or was revoked makes room.
    restart();
    expect((await publish(third, mine)).status).toBe(403);
    now += DAY_MS;
    expect((await publish(third, mine)).status).toBe(201);
    const [one, other] = [ownedCreate("f"), ownedCreate("g")];
    expect((await publish(one, mine)).status).toBe(403);
    await fetch(`${service?.publicUrl}/api/v1/shares/${month.shareId}`, {
      method: "DELETE",
      headers: owner(month.ownerSecret),
    });
    // Two that ask for the last place at once get it once.
    const both = await Promise.all([publish(one, mine), publish(other, mine)]);
    expect(both.map(({ status }) => status).sort()).toEqual([201, 403]);
    // A lower number ends none of them.
    expect((await publish(ownedCreate("h"), { ...mine, mostLinks: 1 })).status).toBe(403);
    expect((await fetch(`${service?.publicUrl}/s/${third.shareId}`)).status).toBe(200);
  });

  test("a link that ended while its update was on the way stays ended", async () => {
    start(BESIDE_CONNECT);
    const mine = { mark: "m".repeat(43), mostLinks: 1, mostDays: Infinity };
    const [first, second] = [ownedCreate("a", { kind: "days", days: 1 }), ownedCreate("b")];
    expect((await publish(first, mine)).status).toBe(201);
    // What an update does once all of it is here, which is after it was let in.
    const store = new ShareStore(dataDir, { clock: () => now, maxTotalBytes: 1_000_000_000 });
    const change = () => store.replace(first.shareId, (link) => ({ ...link, viewCount: 0 }));
    now += DAY_MS - 1;
    expect(change().status).toBe("replaced");
    now += 1;
    expect((await publish(second, mine)).status).toBe(201);
    expect(change().status).toBe("missing");
  });

  test("beside Octant Connect, a link lasts only as long as its account's may", async () => {
    start(BESIDE_CONNECT);
    const ends = async (response: Response) => {
      expect([200, 201]).toContain(response.status);
      const { expiresAt } = (await response.json()) as { expiresAt: string | null };
      return expiresAt === null ? "never" : (Date.parse(expiresAt) - START) / DAY_MS;
    };
    const [never, year] = [{ kind: "never" } as const, { kind: "days", days: 365 } as const];
    const mine = { mark: "m".repeat(43), mostLinks: Infinity, mostDays: 30 };
    const link = ownedCreate("a", never);
    expect(await ends(await publish(link, mine))).toBe(30);
    expect(await ends(await publish(ownedCreate("b", year), mine))).toBe(30);
    expect(await ends(await publish(ownedCreate("c", { kind: "days", days: 7 }), mine))).toBe(7);
    // The answer to one that is sent again stays the same.
    now += 10 * DAY_MS;
    expect(await ends(await publish(link, mine))).toBe(30);

    // Without a pass, or with one for something else, an update cannot make it last longer.
    expect(await ends(await update(link, year))).toBe(30);
    expect(await ends(await update(link, never, { ...mine, mark: "t".repeat(43) }))).toBe(30);
    expect(await ends(await update(link, never, mine, "s".repeat(22)))).toBe(30);
    restart();
    expect(await ends(await update(link, never))).toBe(30);
    expect(await ends(await update(link, { kind: "days", days: 1 }))).toBe(11);
    // With its own account's it goes by what that may have now.
    expect(await ends(await update(link, never, mine))).toBe(40);
    expect(await ends(await update(link, never, { ...mine, mostDays: 5 }))).toBe(15);
    expect(await ends(await update(link, year, { ...mine, mostDays: Infinity }))).toBe(375);
    expect(await ends(await update(link, never))).toBe("never");

    // One from before is nobody's, and goes on as it was.
    const before = ownedCreate("d", never);
    expect(await ends(await publish(before))).toBe("never");
    expect(await ends(await update(before, year, mine))).toBe(375);
    const stored = readFileSync(join(dataDir, "shares", `${before.shareId}.json`), "utf8");
    expect(stored).not.toContain(mine.mark);
  });

  test("ends every link of an account when Octant Connect says that it is gone", async () => {
    start(BESIDE_CONNECT);
    const [mine, theirs] = ["m", "t"].map((letter) => ({
      mark: letter.repeat(43),
      mostLinks: Infinity,
      mostDays: Infinity,
    }));
    const [one, other, kept, nobodys] = ["a", "b", "c", "d"].map((letter) => ownedCreate(letter));
    if (mine === undefined || one === undefined || other === undefined) throw new Error("No link.");
    if (kept === undefined || nobodys === undefined) throw new Error("No link.");
    for (const [link, limits] of [
      [one, mine],
      [other, mine],
      [kept, theirs],
      [nobodys, undefined],
    ] as const) {
      expect((await publish(link, limits)).status).toBe(201);
    }
    const end = async ({
      key = CONNECT_PASS_KEY,
      shareOrigin = service?.publicUrl ?? "",
      expiresAt = now + 60_000,
      signed = mine.mark,
      method = "POST",
    } = {}) => {
      const payload = connectShareEndPayload({ shareOrigin, mark: signed, expiresAt });
      const signature = createHmac("sha256", key).update(payload).digest("base64url");
      return await fetch(`${service?.publicUrl}${CONNECT_SHARE_END_PATH}`, {
        method,
        ...(method === "GET"
          ? {}
          : { body: JSON.stringify({ mark: mine.mark, expiresAt, signature }) }),
      });
    };
    const seen = async () =>
      await Promise.all(
        [one, other, kept, nobodys].map(
          async ({ shareId }) => (await fetch(`${service?.publicUrl}/s/${shareId}`)).status,
        ),
      );

    for (const [asked, status] of [
      [{ key: "x".repeat(43) }, 403],
      [{ shareOrigin: "https://other.example.com" }, 403],
      [{ signed: "t".repeat(43) }, 403],
      [{ expiresAt: now }, 403],
      [{ expiresAt: now + 3_600_000 }, 403],
      [{ method: "GET" }, 404],
    ] as const) {
      expect((await end(asked)).status).toBe(status);
    }
    expect(await seen()).toEqual([200, 200, 200, 200]);

    // Also for links that it only knows from its folder.
    restart();
    const ended = await end();
    expect([ended.status, await ended.json()]).toEqual([200, { ended: 2 }]);
    expect(await seen()).toEqual([410, 410, 200, 200]);
    const left = readdirSync(join(dataDir, "shares")).sort();
    expect(left).toEqual([kept, nobodys].map(({ shareId }) => `${shareId}.json`).sort());
    // What stays of them says when they ended, and nothing of whose they were.
    expect(readFileSync(join(dataDir, "tombstones", `${one.shareId}.json`), "utf8")).not.toContain(
      mine.mark,
    );
    expect(await (await end()).json()).toEqual({ ended: 0 });
    // Whoever has one of them learns the same as after revoking it, and cannot bring it back.
    expect((await publish(one, mine)).status).toBe(410);
  });

  test("ends no account's links where no Octant Connect is beside it", async () => {
    start();
    const asked = await fetch(`${service?.publicUrl}${CONNECT_SHARE_END_PATH}`, {
      method: "POST",
      body: JSON.stringify({ mark: "m".repeat(43), expiresAt: now + 1, signature: "s".repeat(43) }),
    });
    expect(asked.status).toBe(404);
  });

  test("replays an owned create without changing its receipt, payload or protected terms", async () => {
    start();
    const body = {
      ...createBody(undefined, { password: "correct horse" }),
      kind: "canvas-public-share-owned-create",
      shareId: createHash("sha256")
        .update("octant-canvas-public-share-id-v1\0" + "k".repeat(43))
        .digest()
        .subarray(0, 16)
        .toString("base64url"),
      ownerSecret: "k".repeat(43),
    };
    const [first, concurrent] = await Promise.all([create(body), create(body)]);
    expect(concurrent).toEqual(first);
    const path = join(dataDir, "shares", `${first.shareId}.json`);
    const stored = readFileSync(path, "utf8");
    expect(stored.includes(body.ownerSecret)).toBe(false);
    expect(stored.includes("correct horse")).toBe(false);
    now += DAY_MS;
    expect(await create(body)).toEqual(first);
    expect(readFileSync(path, "utf8")).toBe(stored);
    expect(readdirSync(join(dataDir, "shares"))).toHaveLength(1);
    const changed = await fetch(`${service?.publicUrl}/api/v1/shares/${first.shareId}`, {
      method: "PUT",
      headers: owner(body.ownerSecret),
      body: JSON.stringify({
        schemaVersion: 1,
        kind: "canvas-public-share-update",
        document: documentWith([heading], "Updated snapshot"),
        expiry: { kind: "never" },
      }),
    });
    expect(changed.status).toBe(200);
    const updated = readFileSync(path, "utf8");
    expect(await create(body)).toEqual(first);
    expect(readFileSync(path, "utf8")).toBe(updated);
  });

  test("returns idempotent 201 when an identical concurrent owned-create wins between lookup and store.create", async () => {
    start();
    const ownerSecret = "r".repeat(43);
    const shareId = createHash("sha256")
      .update("octant-canvas-public-share-id-v1\0" + ownerSecret)
      .digest()
      .subarray(0, 16)
      .toString("base64url");
    const body = {
      ...createBody(),
      kind: "canvas-public-share-owned-create",
      shareId,
      ownerSecret,
    };
    const originalCreate = ShareStore.prototype.create;
    let raced = false;
    const createSpy = spyOn(ShareStore.prototype, "create").mockImplementation(function (
      this: ShareStore,
      id,
      share,
    ) {
      if (!raced && id === shareId) {
        // Simulate a concurrent identical request winning store.create right
        // after this request passed its pre-write replayOwned() check.
        raced = true;
        expect(originalCreate.call(this, id, share)).toEqual({ status: "created" });
      }
      return originalCreate.call(this, id, share);
    });
    try {
      const response = await fetch(`${service?.publicUrl}/api/v1/shares`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      expect(response.status).toBe(201);
      const created = (await response.json()) as Created;
      expect(created.shareId).toBe(shareId);
      expect(created.ownerSecret).toBe(ownerSecret);
      expect(created.url).toBe(`${service?.publicUrl}/s/${shareId}`);
      expect(raced).toBe(true);
    } finally {
      createSpy.mockRestore();
    }

    // A conflicting owned-create for the same id still returns 409 conflict.
    const conflict = await fetch(`${service?.publicUrl}/api/v1/shares`, {
      method: "POST",
      body: JSON.stringify({ ...body, document: documentWith([heading], "Different title") }),
    });
    expect(conflict.status).toBe(409);
  });

  test("refuses owned-create conflicts after checking the owner without mutating the link", async () => {
    start();
    const body = {
      ...createBody(),
      kind: "canvas-public-share-owned-create",
      shareId: createHash("sha256")
        .update("octant-canvas-public-share-id-v1\0" + "m".repeat(43))
        .digest()
        .subarray(0, 16)
        .toString("base64url"),
      ownerSecret: "m".repeat(43),
    };
    const created = await create(body);
    const path = join(dataDir, "shares", `${created.shareId}.json`);
    const stored = readFileSync(path, "utf8");
    for (const change of [
      { document: documentWith([heading], "Changed") },
      { expiry: { kind: "never" } },
      { password: "different password" },
    ]) {
      const response = await fetch(`${service?.publicUrl}/api/v1/shares`, {
        method: "POST",
        body: JSON.stringify({ ...body, ...change }),
      });
      expect(response.status).toBe(409);
      expect(readFileSync(path, "utf8")).toBe(stored);
    }
    const wrongOwner = await fetch(`${service?.publicUrl}/api/v1/shares`, {
      method: "POST",
      body: JSON.stringify({
        ...body,
        ownerSecret: "n".repeat(43),
        document: documentWith([heading], "Changed"),
      }),
    });
    expect(wrongOwner.status).toBe(403);
    expect(readFileSync(path, "utf8")).toBe(stored);
  });

  test("stores only a hash of the owner secret", async () => {
    start();
    const created = await create(createBody(undefined, { password: "correct horse" }));
    const stored = readFileSync(join(dataDir, "shares", `${created.shareId}.json`), "utf8");
    expect(stored).not.toContain(created.ownerSecret);
    expect(stored).not.toContain("correct horse");
    expect(statSync(join(dataDir, "shares", `${created.shareId}.json`)).mode & 0o777).toBe(0o600);
  });

  test("updates a link in place under the same id and url and bumps what it shows", async () => {
    start();
    const created = await create();
    const update = await fetch(`${service?.publicUrl}/api/v1/shares/${created.shareId}`, {
      method: "PUT",
      headers: owner(created.ownerSecret),
      body: JSON.stringify({
        schemaVersion: 1,
        kind: "canvas-public-share-update",
        document: documentWith([heading], "Renamed plan"),
        expiry: { kind: "never" },
      }),
    });
    expect(update.status).toBe(200);
    const updated = (await update.json()) as { url: string; expiresAt: string | null };
    expect(updated.url).toBe(created.url);
    expect(updated.expiresAt).toBeNull();
    const page = await (await fetch(created.url)).text();
    expect(page).toContain("Renamed plan");
    const status = await fetch(`${service?.publicUrl}/api/v1/shares/${created.shareId}`, {
      headers: owner(created.ownerSecret),
    });
    const body = (await status.json()) as { viewCount: number; kind: string };
    expect(body.kind).toBe("canvas-public-share-status");
    expect(body.viewCount).toBe(1);
  });

  test("answers 403 to a wrong owner secret and to an id that does not exist alike", async () => {
    start();
    const created = await create();
    const wrong = await fetch(`${service?.publicUrl}/api/v1/shares/${created.shareId}`, {
      headers: owner("x".repeat(43)),
    });
    const unknown = await fetch(`${service?.publicUrl}/api/v1/shares/${"A".repeat(22)}`, {
      headers: owner(created.ownerSecret),
    });
    const missing = await fetch(`${service?.publicUrl}/api/v1/shares/${created.shareId}`);
    expect(wrong.status).toBe(403);
    expect(unknown.status).toBe(403);
    expect(missing.status).toBe(403);
    expect(await wrong.text()).toBe(await unknown.text());
  });

  test("answers 410 on the viewer and the owner routes once a link is revoked", async () => {
    start();
    const created = await create();
    const revoked = await fetch(`${service?.publicUrl}/api/v1/shares/${created.shareId}`, {
      method: "DELETE",
      headers: owner(created.ownerSecret),
    });
    expect(revoked.status).toBe(200);
    expect((await revoked.json()) as { kind: string }).toMatchObject({
      kind: "canvas-public-share-revoked",
    });
    expect((await fetch(created.url)).status).toBe(410);
    const status = await fetch(`${service?.publicUrl}/api/v1/shares/${created.shareId}`, {
      headers: owner(created.ownerSecret),
    });
    expect(status.status).toBe(410);
    expect(existsSync(join(dataDir, "shares", `${created.shareId}.json`))).toBe(false);
  });

  test("answers 410 for an expired link and sweeps its payload into a tombstone", async () => {
    start();
    const created = await create();
    now = START + 31 * DAY_MS;
    expect((await fetch(created.url)).status).toBe(410);
    expect(existsSync(join(dataDir, "shares", `${created.shareId}.json`))).toBe(false);
    const tombstone = JSON.parse(
      readFileSync(join(dataDir, "tombstones", `${created.shareId}.json`), "utf8"),
    ) as { reason: string };
    expect(tombstone.reason).toBe("expired");
  });

  test("answers 404 once a tombstone is older than 90 days", async () => {
    start();
    const created = await create();
    await fetch(`${service?.publicUrl}/api/v1/shares/${created.shareId}`, {
      method: "DELETE",
      headers: owner(created.ownerSecret),
    });
    now = START + 89 * DAY_MS;
    expect((await fetch(created.url)).status).toBe(410);
    now = START + 91 * DAY_MS;
    expect((await fetch(created.url)).status).toBe(404);
  });

  test("asks a protected link for its password without showing the title and then grants a cookie", async () => {
    start();
    const created = await create(createBody(undefined, { password: "correct horse" }));
    const locked = await fetch(created.url);
    const lockedPage = await locked.text();
    expect(locked.status).toBe(401);
    expect(lockedPage).toContain("Password-protected artifact");
    expect(lockedPage).not.toContain("Quarterly plan");
    expect(lockedPage).not.toContain("A short summary");

    const form = (password: string) =>
      fetch(created.url, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ password }),
      });
    expect((await form("wrong password")).status).toBe(401);

    const accepted = await form("correct horse");
    expect(accepted.status).toBe(303);
    expect(accepted.headers.get("location")).toBe(`/s/${created.shareId}`);
    expect(accepted.headers.get("location")).not.toContain("correct");
    const cookie = accepted.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).toContain(`Path=/s/${created.shareId}`);
    expect(cookie).not.toContain("correct");

    const viewed = await fetch(created.url, { headers: { cookie: cookie.split(";")[0] ?? "" } });
    expect(viewed.status).toBe(200);
    expect(await viewed.text()).toContain("Quarterly plan");
  });

  test("voids a view grant when the link is updated", async () => {
    start();
    const created = await create(createBody(undefined, { password: "correct horse" }));
    const accepted = await fetch(created.url, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ password: "correct horse" }),
    });
    const cookie = (accepted.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    await fetch(`${service?.publicUrl}/api/v1/shares/${created.shareId}`, {
      method: "PUT",
      headers: owner(created.ownerSecret),
      body: JSON.stringify({
        schemaVersion: 1,
        kind: "canvas-public-share-update",
        document: documentWith([heading]),
        expiry: { kind: "days", days: 5 },
      }),
    });
    expect((await fetch(created.url, { headers: { cookie } })).status).toBe(401);
  });

  test("limits password attempts per link", async () => {
    start();
    const created = await create(createBody(undefined, { password: "correct horse" }));
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 7; attempt += 1) {
      const response = await fetch(created.url, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ password: `wrong guess ${String(attempt)}` }),
      });
      statuses.push(response.status);
    }
    expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(statuses[5]).toBe(429);
  });

  test("sends the privacy headers and the exact policy on every viewer page and no script", async () => {
    start();
    const created = await create();
    for (const response of [
      await fetch(created.url),
      await fetch(`${service?.publicUrl}/static/viewer.css`),
      await fetch(`${service?.publicUrl}/s/${"B".repeat(22)}`),
    ]) {
      expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow, noarchive");
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("cross-origin-opener-policy")).toBe("same-origin");
      expect(response.headers.get("permissions-policy")).toBe(
        "camera=(), microphone=(), geolocation=()",
      );
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("strict-transport-security")).toBeNull();
      expect(response.headers.get("content-security-policy")).toBe(
        `default-src 'none'; script-src 'none'; style-src 'self'; font-src 'self'; img-src 'self' data:; frame-src ${service?.usercontentUrl}; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
      );
    }
    const page = await (await fetch(created.url)).text();
    expect(page.toLowerCase()).not.toContain("<script");
    expect(page).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(page).toContain('<meta property="og:title" content="Quarterly plan">');
    expect(page).toContain('<meta name="twitter:card" content="summary">');
    expect(page).toContain("Shared with Octant");
  });

  test("names the operator's abuse contact on the page when one is configured", async () => {
    start({ abuseContact: "abuse@example.test" });
    const created = await create();
    expect(await (await fetch(created.url)).text()).toContain("abuse@example.test");
  });

  test("escapes author text instead of drawing it as markup", async () => {
    start();
    const hostile = `<script>alert("x")</script><img src=x onerror=alert(1)>`;
    const created = await create(
      createBody([
        { ...heading, text: hostile },
        prose(hostile),
        {
          blockId: "link",
          schemaVersion: 1,
          kind: "link",
          label: hostile,
          href: "https://example.test/a?x=1&y=2",
        },
      ]),
    );
    const page = await (await fetch(created.url)).text();
    expect(page).not.toContain("<script");
    expect(page).not.toContain("<img");
    expect(page).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(page).toContain('rel="noopener noreferrer nofollow ugc"');
  });

  test("draws tables, charts, metrics, callouts, code, math, and diagrams as readable HTML", async () => {
    start();
    const created = await create(
      createBody([
        {
          blockId: "t",
          schemaVersion: 1,
          kind: "table",
          columns: [
            { id: "name", label: "Name", type: "text" },
            { id: "share", label: "Share", type: "number", format: "percent" },
          ],
          rows: [["Alpha", 0.25]],
        },
        {
          blockId: "c",
          schemaVersion: 1,
          kind: "chart",
          chartType: "bar",
          series: [{ seriesId: "s", label: "Revenue", points: [{ x: "Q1", y: 1200 }] }],
        },
        {
          blockId: "m",
          schemaVersion: 1,
          kind: "metric",
          label: "Users",
          value: 1234567,
          format: "compact",
        },
        { blockId: "k", schemaVersion: 1, kind: "callout", tone: "warning", text: "Mind the gap" },
        {
          blockId: "code",
          schemaVersion: 1,
          kind: "code-excerpt",
          language: "ts",
          code: "a < b && c",
        },
        { blockId: "math", schemaVersion: 1, kind: "math", layout: "display", source: "x^2 < y" },
        {
          blockId: "d",
          schemaVersion: 1,
          kind: "diagram",
          nodes: [
            { nodeId: "a", label: "Client" },
            { nodeId: "b", label: "Server" },
          ],
          edges: [{ edgeId: "e", source: "a", target: "b", label: "calls" }],
        },
      ]),
    );
    const page = await (await fetch(created.url)).text();
    expect(page).toContain('<th scope="col">Share</th>');
    expect(page).toContain("25%");
    expect(page).toContain("bar chart, shown as data");
    expect(page).toContain("1.23M");
    expect(page).toContain("Mind the gap");
    expect(page).toContain("a &lt; b &amp;&amp; c");
    expect(page).toContain("<code>x^2 &lt; y</code>");
    expect(page).toContain("Client → Server: calls");
  });

  test("draws a waterfall, a bullet, and a slope chart as their readings tables", async () => {
    start();
    const chart = (chartType: string, series: ReadonlyArray<unknown>) => ({
      blockId: chartType,
      schemaVersion: 48,
      kind: "chart",
      chartType,
      series,
    });
    const created = await create(
      createBody([
        chart("waterfall", [
          {
            seriesId: "profit",
            label: "Profit",
            points: [
              { x: "Opening", y: 100, total: true },
              { x: "Costs", y: -15 },
              { x: "Closing", y: 85, total: true },
            ],
          },
        ]),
        chart("bullet", [
          {
            seriesId: "sales",
            label: "Sales",
            points: [{ x: "North", y: 84, target: 90, bands: [60, 80, 100] }],
          },
        ]),
        chart("slope", [
          {
            seriesId: "free",
            label: "Free",
            points: [
              { x: "Spring", y: 8 },
              { x: "Autumn", y: 6 },
            ],
          },
        ]),
      ]),
    );
    const page = await (await fetch(created.url)).text();
    expect(page).toContain("waterfall chart, shown as data");
    expect(page).toContain('<th scope="col">Running total</th>');
    expect(page).toContain("<td>Costs</td><td>\u221215</td><td>85</td>");
    expect(page).toContain("<td>Closing</td><td>Total</td><td>85</td>");
    expect(page).toContain("<td>North</td><td>84</td><td>90</td><td>93.3%</td><td>3 of 3</td>");
    expect(page).toContain('<th scope="col">Spring</th>');
    expect(page).toContain("<td>Free</td><td>8</td><td>6</td><td>\u22122</td><td>\u221225%</td>");
  });

  test("writes a chart's data story in order under its readings, each step with what it shows", async () => {
    start();
    const created = await create(
      createBody([
        {
          blockId: "plans",
          schemaVersion: 49,
          kind: "chart",
          chartType: "line",
          series: [
            {
              seriesId: "team",
              label: "Team",
              points: [
                { x: "Q1", y: 410 },
                { x: "Q2", y: 520 },
                { x: "Q3", y: 760 },
              ],
            },
          ],
          story: [
            { stepId: "start", label: "Where it began", text: "Team began small." },
            {
              stepId: "turn",
              label: "Where it turned",
              text: "Team grew <fast>.",
              range: { from: "Q2", to: "Q3" },
              note: { seriesId: "team", x: "Q3", text: "Launch" },
            },
          ],
        },
      ]),
    );
    const page = await (await fetch(created.url)).text();
    expect(page).toContain("<td>Team</td><td>Q1</td><td>410</td>");
    expect(page).toContain(
      '<ol class="story"><li><p><strong>Where it began</strong></p><p>Team began small.</p><p class="note">Shows every reading.</p></li>',
    );
    // A step's text is written as text, never as markup.
    expect(page).toContain("<p>Team grew &lt;fast&gt;.</p>");
    expect(page).toContain('<p class="note">Shows Q2 through Q3. Notes Team at Q3: Launch</p>');
    expect(page.indexOf("Where it began")).toBeLessThan(page.indexOf("Where it turned"));
  });

  test("writes a sheet's summaries under it as the tables the host computed", async () => {
    start();
    const created = await create(
      createBody([
        {
          blockId: "seats",
          schemaVersion: 50,
          kind: "spreadsheet",
          title: "Seats",
          sheets: [
            {
              sheetId: "seats",
              name: "Seats",
              columns: [
                { id: "team", label: "Team", type: "text" },
                { id: "cost", label: "Cost", type: "number" },
              ],
              rows: [{ id: "r1", cells: ["North", 120] }],
              summaries: [
                {
                  summaryId: "by-team",
                  title: "Cost by <Team>",
                  columns: ["Team", "Total of Cost"],
                  rows: [["North", 120]],
                  total: ["All rows", 120],
                },
              ],
            },
          ],
        },
      ]),
    );
    const page = await (await fetch(created.url)).text();
    expect(page).toContain(
      '<h4>Cost by &lt;Team&gt;</h4><div class="table-scroll"><table class="summary"><thead><tr><th scope="col">Team</th><th scope="col">Total of Cost</th></tr></thead><tbody><tr><td>North</td><td>120</td></tr></tbody><tfoot><tr><td>All rows</td><td>120</td></tr></tfoot></table></div>',
    );
    expect(page.indexOf("<td>North</td><td>120</td></tr></tbody></table>")).toBeLessThan(
      page.indexOf("<h4>Cost by"),
    );
  });

  test("draws a static design as an empty-sandbox frame on the user-content origin", async () => {
    start();
    const created = await create(createBody([heading, design()]));
    const page = await (await fetch(created.url)).text();
    const frame = /<iframe[^>]*>/.exec(page)?.[0] ?? "";
    expect(frame).toContain('sandbox=""');
    expect(frame).toContain(`src="${service?.usercontentUrl}/f/${created.shareId}/landing?t=`);
    expect(frame).not.toContain("allow-same-origin");
  });

  test("keeps opening a link published under an earlier share version after the service learns a newer one", async () => {
    start();
    const body = createBody([heading, prose("Published before images")]);
    const created = await create({
      ...body,
      document: { ...body.document, shareSchemaVersion: 17 },
    });
    // The service reads the stored document back on every view and owner call.
    const view = await fetch(created.url);
    expect(view.status).toBe(200);
    expect(await view.text()).toContain("Published before images");
    const status = await fetch(`${service?.publicUrl}/api/v1/shares/${created.shareId}`, {
      headers: owner(created.ownerSecret),
    });
    expect(status.status).toBe(200);
  });

  test("draws the images a share carries on the page and in design frames, and takes images past the document budget", async () => {
    start();
    // A picture larger than the whole document budget still leaves with its
    // share: images count against their own budget, not the text's.
    const bytes = Buffer.alloc(CANVAS_PUBLIC_SHARE_MAX_DOCUMENT_BYTES + 1024, 7);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const data = bytes.toString("base64");
    const image = {
      imageRef: "image-1",
      mediaType: "image/png",
      byteLength: bytes.byteLength,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      data,
    };
    const cover = {
      blockId: "cover",
      schemaVersion: 30,
      kind: "image",
      alt: "A lighthouse at dusk",
      caption: "Cover art",
      imageRef: "image-1",
    };
    const framed = design({
      frames: [
        { frameId: "home", title: "Home", html: '<img src="octant-asset:hero" alt="Hero">' },
      ],
      assets: [{ assetId: "hero", imageRef: "image-1" }],
    });
    const body = createBody([cover, framed]);
    const created = await create({ ...body, document: { ...body.document, images: [image] } });
    const page = await (await fetch(created.url)).text();
    // Each image is served once at its own address on the share's path.
    const viewerImage = `/s/${created.shareId}/images/${image.sha256}`;
    expect(page).toContain(
      `<figure class="image"><img src="${viewerImage}" alt="A lighthouse at dusk"><figcaption>Cover art</figcaption></figure>`,
    );
    expect(page).not.toContain(data.slice(0, 64));
    const served = await fetch(`${service?.publicUrl}${viewerImage}`);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/png");
    // The browser asks again before reusing it, so a revoked link stops serving it.
    expect(served.headers.get("cache-control")).toBe("private, no-cache");
    expect(served.headers.get("etag")).toBe(`"${image.sha256}"`);
    const revalidated = await fetch(`${service?.publicUrl}${viewerImage}`, {
      headers: { "if-none-match": `"${image.sha256}"` },
    });
    expect(revalidated.status).toBe(304);
    expect(revalidated.headers.get("content-type")).toBeNull();
    expect(Buffer.from(await served.arrayBuffer()).equals(bytes)).toBe(true);
    // An image the share does not carry is not found.
    expect(
      (await fetch(`${service?.publicUrl}/s/${created.shareId}/images/${"0".repeat(64)}`)).status,
    ).toBe(404);

    const frameSrc = (
      /src="([^"]+)"/.exec(/<iframe[^>]*>/.exec(page)?.[0] ?? "")?.[1] ?? ""
    ).replace(/&amp;/g, "&");
    const frameResponse = await fetch(frameSrc);
    const frameImages = `${service?.usercontentUrl}/f/${created.shareId}/landing/images/`;
    expect(frameResponse.headers.get("content-security-policy")).toContain(
      `img-src data: ${frameImages};`,
    );
    const frame = await frameResponse.text();
    expect(frame).not.toContain("octant-asset:");
    const frameImage = /<img src="([^"]+)" alt="Hero">/.exec(frame)?.[1] ?? "";
    expect(frameImage.startsWith(`/f/${created.shareId}/landing/images/${image.sha256}?t=`)).toBe(
      true,
    );
    const drawn = await fetch(`${service?.usercontentUrl}${frameImage}`);
    expect(drawn.status).toBe(200);
    // A sandboxed frame's own images are a cross-origin load to it.
    expect(drawn.headers.get("access-control-allow-origin")).toBe("*");
    expect(Buffer.from(await drawn.arrayBuffer()).equals(bytes)).toBe(true);
    // A prototype left open past its frame token still draws its images.
    now += 11 * 60_000;
    expect((await fetch(`${service?.usercontentUrl}${frameImage}`)).status).toBe(200);
    // The frame's image answers only under the frame's token.
    expect(
      (await fetch(`${service?.usercontentUrl}${frameImage.split("?")[0] ?? ""}`)).status,
    ).toBe(403);

    // A revoked share serves its images no more.
    await fetch(`${service?.publicUrl}/api/v1/shares/${created.shareId}`, {
      method: "DELETE",
      headers: owner(created.ownerSecret),
    });
    expect((await fetch(`${service?.publicUrl}${viewerImage}`)).status).toBe(404);
    expect((await fetch(`${service?.usercontentUrl}${frameImage}`)).status).toBe(404);
  });

  test("serves a protected link's images only with its password grant", async () => {
    start();
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const image = {
      imageRef: "image-1",
      mediaType: "image/png",
      byteLength: bytes.byteLength,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      data: bytes.toString("base64"),
    };
    const cover = {
      blockId: "cover",
      schemaVersion: 30,
      kind: "image",
      alt: "Cover",
      imageRef: "image-1",
    };
    const body = createBody([cover], { password: "correct horse" });
    const created = await create({ ...body, document: { ...body.document, images: [image] } });
    const address = `${service?.publicUrl}/s/${created.shareId}/images/${image.sha256}`;
    expect((await fetch(address)).status).toBe(404);
    const unlocked = await fetch(created.url, {
      method: "POST",
      body: new URLSearchParams({ password: "correct horse" }),
      redirect: "manual",
    });
    const cookie = (unlocked.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const granted = await fetch(address, { headers: { cookie } });
    expect(granted.status).toBe(200);
    expect(Buffer.from(await granted.arrayBuffer()).equals(bytes)).toBe(true);
  });

  test("offers a running prototype only as a link until the viewer asks to run it", async () => {
    start();
    const created = await create(createBody([design({ runsScript: true })]));
    const before = await (await fetch(created.url)).text();
    expect(before).not.toContain("<iframe");
    expect(before).toContain(`/s/${created.shareId}?run=landing#landing`);
    const after = await (await fetch(`${created.url}?run=landing`)).text();
    const frame = /<iframe[^>]*>/.exec(after)?.[0] ?? "";
    expect(frame).toContain('sandbox="allow-scripts"');
    expect(frame).not.toContain("allow-same-origin");
    const other = await (await fetch(`${created.url}?run=nothing`)).text();
    expect(other).not.toContain("<iframe");
  });

  test("draws a running design's brand, runs one that names kit libraries, and says what cannot run here", async () => {
    start();
    const branded = await create(
      createBody([
        design({
          blockId: "proto",
          schemaVersion: 38,
          runsScript: true,
          theme: "brand",
          brand: { "color-primary": "#0f766e", "font-heading": "Fraunces, serif" },
        }),
      ]),
    );
    const page = await (await fetch(`${branded.url}?run=proto`)).text();
    const src = (/<iframe[^>]*src="([^"]+)"/.exec(page)?.[1] ?? "").replace(/&amp;/g, "&");
    const frame = await fetch(src);
    expect(frame.headers.get("content-security-policy")).toContain("allow-scripts");
    const framePage = await frame.text();
    expect(framePage).toContain("--brand-color-primary: #0f766e;");
    expect(framePage).toContain("--oct-accent: #0f766e;");
    // A running frame's policy loads no font, so the brand's faces are not asked for.
    expect(framePage).not.toContain("@font-face");

    const kitted = await create(
      createBody([
        design({
          blockId: "scene",
          schemaVersion: 38,
          runsScript: true,
          libraries: ["three", "d3"],
        }),
      ]),
    );
    // The service holds the kit, so a page that names libraries runs after Run.
    const before = await (await fetch(kitted.url)).text();
    expect(before).toContain(`/s/${kitted.shareId}?run=scene#scene`);
    expect(before).not.toContain("<iframe");
    const asked = await (await fetch(`${kitted.url}?run=scene`)).text();
    const kitSrc = (/<iframe[^>]*src="([^"]+)"/.exec(asked)?.[1] ?? "").replace(/&amp;/g, "&");
    const kitFrame = await fetch(kitSrc);
    expect(kitFrame.status).toBe(200);
    expect(kitFrame.headers.get("content-security-policy")).toContain("connect-src 'none'");
    const kitPage = await kitFrame.text();
    // Each library is one classic script, ahead of the author's markup.
    const three = kitPage.indexOf('globalThis["THREE"]');
    expect(three).toBeGreaterThan(0);
    expect(three).toBeLessThan(kitPage.indexOf("<h1>Hello</h1>"));

    // reveal.js brings its stylesheet, written ahead of the page's own styles.
    const slideshow = await create(
      createBody([
        design({ blockId: "talk", schemaVersion: 53, runsScript: true, libraries: ["reveal"] }),
      ]),
    );
    const shownTalk = await (await fetch(`${slideshow.url}?run=talk`)).text();
    const talkSrc = (/<iframe[^>]*src="([^"]+)"/.exec(shownTalk)?.[1] ?? "").replace(/&amp;/g, "&");
    const talkPage = await (await fetch(talkSrc)).text();
    const revealStyle = talkPage.indexOf("reveal.js 6.0.2's stylesheet");
    expect(talkPage).toContain("reveal.js 6.0.2, from Octant's library kit");
    expect(revealStyle).toBeGreaterThan(0);
    expect(revealStyle).toBeLessThan(talkPage.indexOf("<h1>Hello</h1>"));

    // A script written as JSX cannot run here: only Octant turns it into script.
    const written = await create(
      createBody([
        design({
          blockId: "app",
          schemaVersion: 44,
          runsScript: true,
          libraries: ["react"],
          frames: [
            {
              frameId: "home",
              title: "Home",
              html: '<div id="root"></div><script type="text/jsx">ReactDOM.createRoot(root).render(<p>Hi</p>);</script>',
            },
          ],
        }),
      ]),
    );
    const jsx = await (await fetch(written.url)).text();
    expect(jsx).toContain(
      "This prototype writes its script as JSX, which only Octant turns into script.",
    );
    expect(jsx).not.toContain("?run=app");
    expect(await (await fetch(`${written.url}?run=app`)).text()).not.toContain("<iframe");

    // From share version 36 the host sends the plain script it made of the
    // JSX beside it, and the link runs that; the service transforms nothing.
    const plain = await create(
      createBody([
        design({
          blockId: "app",
          schemaVersion: 53,
          runsScript: true,
          libraries: ["react"],
          frames: [
            {
              frameId: "home",
              title: "Home",
              html: '<div id="root"></div><script type="text/jsx">ReactDOM.createRoot(root).render(<p>Hi</p>);</script>',
              runningHtml:
                '<div id="root"></div><script>ReactDOM.createRoot(root).render(React.createElement("p", null, "Hi"));</script>',
            },
          ],
        }),
      ]),
    );
    const offered = await (await fetch(plain.url)).text();
    expect(offered).not.toContain("writes its script as JSX");
    expect(offered).toContain(`/s/${plain.shareId}?run=app#app`);
    const ran = await (await fetch(`${plain.url}?run=app`)).text();
    const ranSrc = (/<iframe[^>]*src="([^"]+)"/.exec(ran)?.[1] ?? "").replace(/&amp;/g, "&");
    const ranPage = await (await fetch(ranSrc)).text();
    expect(ranPage).toContain('React.createElement("p", null, "Hi")');
    expect(ranPage).not.toContain("text/jsx");

    const reading = await create(
      createBody([
        {
          blockId: "sales",
          schemaVersion: 47,
          kind: "table",
          columns: [{ id: "month", label: "Month", type: "text" }],
          rows: [["May"]],
        },
        design({
          blockId: "calculator",
          schemaVersion: 47,
          runsScript: true,
          data: [{ name: "sales", blockId: "sales" }],
        }),
      ]),
    );
    const shown = await (await fetch(reading.url)).text();
    expect(shown).toContain(
      "This prototype reads this artifact's own tables and sheets, which this link cannot run.",
    );
    expect(shown).not.toContain("?run=calculator");
    expect(await (await fetch(`${reading.url}?run=calculator`)).text()).not.toContain("<iframe");
  });

  test("serves frames only for a valid token, under the static or running policy", async () => {
    start();
    const created = await create(createBody([design({ runsScript: true })]));
    const staticDesign = await create(createBody([design()]));

    const runningPage = await (await fetch(`${created.url}?run=landing`)).text();
    const runningSrc =
      /src="([^"]+)"/.exec(/<iframe[^>]*>/.exec(runningPage)?.[0] ?? "")?.[1] ?? "";
    const running = await fetch(runningSrc.replace(/&amp;/g, "&"));
    expect(running.status).toBe(200);
    expect(running.headers.get("content-security-policy")).toBe(
      `sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors ${service?.publicUrl}`,
    );
    expect(await running.text()).toContain("<h1>Hello</h1>");

    const staticPage = await (await fetch(staticDesign.url)).text();
    const staticSrc = (
      /src="([^"]+)"/.exec(/<iframe[^>]*>/.exec(staticPage)?.[0] ?? "")?.[1] ?? ""
    ).replace(/&amp;/g, "&");
    const served = await fetch(staticSrc);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-security-policy")).toBe(
      `sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors ${service?.publicUrl}`,
    );
    expect(served.headers.get("x-robots-tag")).toContain("noindex");

    const forged = staticSrc.replace(/\.[^.]+$/, ".AAAA");
    expect((await fetch(forged)).status).toBe(403);
    expect((await fetch(staticSrc.split("?")[0] ?? "")).status).toBe(403);

    now += 11 * 60_000;
    expect((await fetch(staticSrc)).status).toBe(403);
  });

  test("signs a static design's frame address for static mode only", async () => {
    start();
    const created = await create(createBody([design()]));
    const page = await (await fetch(created.url)).text();
    expect(page).toContain("?t=static.");
    expect(page).not.toContain("?t=running.");
  });

  test("refuses an oversized body with 413 and an unknown field with 400", async () => {
    start({ maxDocumentBytes: 4_096 });
    const big = await fetch(`${service?.publicUrl}/api/v1/shares`, {
      method: "POST",
      body: JSON.stringify(createBody([prose("x".repeat(40_000))])),
    });
    expect(big.status).toBe(413);
    expect((await big.json()) as { code: string }).toMatchObject({
      kind: "canvas-public-share-refused",
      code: "too-large",
    });
    const unknown = await fetch(`${service?.publicUrl}/api/v1/shares`, {
      method: "POST",
      body: JSON.stringify({ ...createBody(), surprise: true }),
    });
    expect(unknown.status).toBe(400);
    expect(((await unknown.json()) as { code: string }).code).toBe("malformed");
    const longExpiry = await fetch(`${service?.publicUrl}/api/v1/shares`, {
      method: "POST",
      body: JSON.stringify({ ...createBody(), expiry: { kind: "days", days: 366 } }),
    });
    expect(longExpiry.status).toBe(400);
  });

  test("answers unavailable to a create past the storage cap", async () => {
    start({ maxTotalBytes: 100 });
    const response = await fetch(`${service?.publicUrl}/api/v1/shares`, {
      method: "POST",
      body: JSON.stringify(createBody()),
    });
    expect(response.status).toBe(503);
  });

  test("answers 429 to creates past the per-minute limit and again after the window", async () => {
    start();
    const statuses: number[] = [];
    for (let index = 0; index < 11; index += 1) {
      const response = await fetch(`${service?.publicUrl}/api/v1/shares`, {
        method: "POST",
        body: JSON.stringify(createBody()),
      });
      statuses.push(response.status);
    }
    expect(statuses.filter((status) => status === 201)).toHaveLength(10);
    expect(statuses[10]).toBe(429);
    const secret = "v".repeat(43);
    const id = createHash("sha256")
      .update("octant-canvas-public-share-id-v1\0" + secret)
      .digest()
      .subarray(0, 16)
      .toString("base64url");
    expect(
      (
        await fetch(`${service?.publicUrl}/api/v1/shares/${id}`, {
          method: "DELETE",
          headers: owner(secret),
        })
      ).status,
    ).toBe(429);
    expect(readdirSync(join(dataDir, "tombstones"))).toHaveLength(0);
    now += 61_000;
    const later = await fetch(`${service?.publicUrl}/api/v1/shares`, {
      method: "POST",
      body: JSON.stringify(createBody()),
    });
    expect(later.status).toBe(201);
  });

  test("stores a report without the reporter's address", async () => {
    start();
    const created = await create();
    const response = await fetch(`${service?.publicUrl}/api/v1/shares/${created.shareId}/reports`, {
      method: "POST",
      body: JSON.stringify({
        schemaVersion: 1,
        kind: "canvas-public-share-report",
        reason: "spam",
        detail: "looks like spam",
      }),
    });
    expect(response.status).toBe(202);
    const form = await fetch(`${created.url}/report`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ reason: "phishing", detail: "" }),
    });
    expect(form.status).toBe(200);
    const files = readdirSync(join(dataDir, "reports"));
    expect(files).toHaveLength(2);
    for (const file of files) {
      const text = readFileSync(join(dataDir, "reports", file), "utf8");
      expect(text).toContain(created.shareId);
      expect(text).not.toContain("127.0.0.1");
      expect(Object.keys(JSON.parse(text) as object).sort()).toEqual(
        expect.arrayContaining(["createdAt", "reason", "shareId"]),
      );
    }
  });

  test("answers 410 removed after an operator takedown, and frees the link's bytes", async () => {
    // Room for one link and not two, so a second create passes only if the
    // running service counted the takedown.
    const oneLink = Buffer.byteLength(JSON.stringify(createBody().document), "utf8");
    start({ maxTotalBytes: Math.floor(oneLink * 1.5), operatorToken: OPERATOR_TOKEN });
    const created = await create();
    const operator = operatorEnv();
    expect(await runTakedown([created.shareId], operator)).toMatchObject({ code: 0 });
    const response = await fetch(created.url);
    expect(response.status).toBe(410);
    expect(await response.text()).toContain("This artifact was removed.");
    await create();
    expect((await runTakedown([created.shareId], operator)).message).toContain("already gone");
    expect(await runTakedown(["C".repeat(22)], operator)).toMatchObject({ code: 1 });
  });

  test("refuses a takedown with the wrong operator token and keeps the link", async () => {
    start({ operatorToken: OPERATOR_TOKEN });
    const created = await create();
    const outcome = await runTakedown([created.shareId], {
      ...operatorEnv(),
      OCTANT_SHARE_OPERATOR_TOKEN: "w".repeat(40),
    });
    expect(outcome).toEqual({ code: 1, message: "The service refused the operator token." });
    expect((await fetch(created.url)).status).toBe(200);
  });

  test("a tombstone beside a surviving payload does not reopen the link", async () => {
    start();
    const created = await create();
    const payload = join(dataDir, "shares", `${created.shareId}.json`);
    const content = readFileSync(payload, "utf8");
    // A stop between the tombstone write and the payload delete leaves both files.
    writeFileSync(
      join(dataDir, "tombstones", `${created.shareId}.json`),
      JSON.stringify({ goneAt: new Date(now).toISOString(), reason: "taken-down" }),
    );
    expect((await fetch(created.url)).status).toBe(410);
    // The tombstone is final: the surviving payload is reconciled away, not served.
    expect(existsSync(payload)).toBe(false);
    const update = await fetch(`${service?.publicUrl}/api/v1/shares/${created.shareId}`, {
      method: "PUT",
      headers: owner(created.ownerSecret),
      body: JSON.stringify({
        schemaVersion: 1,
        kind: "canvas-public-share-update",
        document: documentWith([heading], "Back again"),
        expiry: { kind: "never" },
      }),
    });
    expect(update.status).not.toBe(200);
    // The same crash state is reconciled on restart, before any request.
    writeFileSync(payload, content);
    const restarted = new ShareStore(dataDir, { clock: () => now, maxTotalBytes: 1_000_000_000 });
    expect(restarted.lookup(created.shareId).status).toBe("gone");
    expect(existsSync(payload)).toBe(false);
  });

  test("answers the health check with ok and nothing else", async () => {
    start();
    const response = await fetch(`${service?.publicUrl}/healthz`);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ok");
  });

  test("generates the frame key once with owner-only permissions", async () => {
    start();
    await create(createBody([design()]));
    const created = await create(createBody([design()]));
    await fetch(created.url);
    const path = join(dataDir, "frame-key");
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(Buffer.from(readFileSync(path, "utf8"), "base64url")).toHaveLength(32);
  });
});

describe("carried images in the store", () => {
  /** A PNG-signed raster of one repeated byte, with the entry a document carries it as. */
  function picture(ref: string, fill: number, size = 256 * 1024) {
    const bytes = Buffer.alloc(size, fill);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    return {
      bytes,
      sha256,
      entry: {
        imageRef: ref,
        mediaType: "image/png",
        byteLength: bytes.byteLength,
        sha256,
        data: bytes.toString("base64"),
      },
    };
  }
  type Picture = ReturnType<typeof picture>;

  const imageBlock = (ref: string) => ({
    blockId: `block-${ref}`,
    schemaVersion: 30,
    kind: "image",
    alt: "A picture",
    imageRef: ref,
  });

  /** A design that shows the first picture, and an image block for each other one. */
  function pictureDocument(
    pictures: ReadonlyArray<Picture>,
    // Text of several bytes a character, so a range counted in characters misses.
    text = 'Blåbær "quoted" 🫐 \\ and a line\nbreak',
  ) {
    const [first, ...others] = pictures.map((each) => each.entry.imageRef);
    return {
      ...documentWith([
        prose(text),
        design({
          frames: [{ frameId: "home", title: "Home", html: '<img src="octant-asset:hero">' }],
          assets: [{ assetId: "hero", imageRef: first }],
        }),
        ...others.map(imageBlock),
      ]),
      images: pictures.map((each) => each.entry),
    };
  }

  const createPictures = (pictures: ReadonlyArray<Picture>, extra = {}) =>
    create({ ...createBody(undefined, extra), document: pictureDocument(pictures) });

  const viewerImage = (id: string, sha256: string) =>
    `${service?.publicUrl}/s/${id}/images/${sha256}`;

  async function frameImage(created: Created): Promise<string> {
    const page = await (await fetch(created.url)).text();
    const src = /src="([^"]+)"/.exec(/<iframe[^>]*>/.exec(page)?.[0] ?? "")?.[1] ?? "";
    const frame = await (await fetch(src.replace(/&amp;/g, "&"))).text();
    return `${service?.usercontentUrl}${/<img src="([^"]+)"/.exec(frame)?.[1] ?? ""}`;
  }

  const update = (created: Created, document: unknown) =>
    fetch(`${service?.publicUrl}/api/v1/shares/${created.shareId}`, {
      method: "PUT",
      headers: owner(created.ownerSecret),
      body: JSON.stringify({
        schemaVersion: 1,
        kind: "canvas-public-share-update",
        document,
        expiry: { kind: "days", days: 30 },
      }),
    });

  const revoke = (created: Created) =>
    fetch(`${service?.publicUrl}/api/v1/shares/${created.shareId}`, {
      method: "DELETE",
      headers: owner(created.ownerSecret),
    });

  const sharePath = (id: string) => join(dataDir, "shares", `${id}.json`);

  function serve(overrides: Partial<ShareConfig> = {}): void {
    const config = readShareConfig({
      OCTANT_SHARE_DATA_DIR: dataDir,
      OCTANT_SHARE_PORT: "0",
      OCTANT_SHARE_USERCONTENT_PORT: "0",
    });
    if (config.status !== "ok") throw new Error("Fixture configuration refused.");
    service?.stop();
    service = startShareService({ ...config.config, ...overrides }, { clock: () => now });
  }

  /** The bytes read from share files while `act` runs. */
  async function shareBytesRead(act: () => Promise<void>): Promise<number> {
    let total = 0;
    const whole = fs.readFileSync;
    const part = fs.readSync;
    const spies = [
      spyOn(fs, "readFileSync").mockImplementation(((path: string, ...rest: never[]) => {
        const content = whole(path, ...rest);
        if (String(path).startsWith(join(dataDir, "shares"))) total += content.length;
        return content;
      }) as never),
      spyOn(fs, "readSync").mockImplementation(((...args: Parameters<typeof part>) => {
        const count = part(...args);
        total += count;
        return count;
      }) as never),
    ];
    try {
      await act();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    return total;
  }

  /** Every file under the data directory whose content names `text`. */
  function filesNaming(text: string): ReadonlyArray<string> {
    return readdirSync(dataDir, { recursive: true, withFileTypes: true })
      .filter((each) => each.isFile())
      .map((each) => join(each.parentPath, each.name))
      .filter((path) => readFileSync(path, "utf8").includes(text));
  }

  /** The share as the version before byte-range reads stored it: one plain JSON document. */
  function storeAsEarlierVersion(id: string): void {
    const stored = JSON.parse(readFileSync(sharePath(id), "utf8")) as Record<string, unknown>;
    const { document, createdAt, updatedAt, expiresAt, byteLength, ...rest } = stored;
    const { passwordHash, ownerSecretHash, revision, viewCount, creation } = rest;
    writeFileSync(
      sharePath(id),
      JSON.stringify({
        ...(creation === undefined ? {} : { creation }),
        document: decodeCanvasPublicShareDocument(document),
        createdAt,
        updatedAt,
        expiresAt,
        byteLength,
        passwordHash,
        ownerSecretHash,
        revision,
        viewCount,
      }),
    );
  }

  test("reads only the image a reader asks for and the share's small metadata", async () => {
    start();
    const pictures = [1, 2, 3, 4].map((fill) => picture(`image-${String(fill)}`, fill));
    const [first, second] = pictures as [Picture, Picture];
    const created = await createPictures(pictures);
    const inFrame = await frameImage(created);
    const imageText = first.entry.data.length;

    const viewed = await shareBytesRead(async () => {
      const response = await fetch(viewerImage(created.shareId, second.sha256));
      expect(Buffer.from(await response.arrayBuffer()).equals(second.bytes)).toBe(true);
    });
    expect(viewed).toBeGreaterThanOrEqual(imageText);
    expect(viewed).toBeLessThan(imageText + 8 * 1024);

    const framed = await shareBytesRead(async () => {
      const response = await fetch(inFrame);
      expect(Buffer.from(await response.arrayBuffer()).equals(first.bytes)).toBe(true);
    });
    expect(framed).toBeGreaterThanOrEqual(imageText);
    expect(framed).toBeLessThan(imageText + 8 * 1024);

    const revalidated = await shareBytesRead(async () => {
      const response = await fetch(viewerImage(created.shareId, second.sha256), {
        headers: { "if-none-match": `"${second.sha256}"` },
      });
      expect(response.status).toBe(304);
    });
    expect(revalidated).toBeLessThan(8 * 1024);
  });

  test("reads no image for a reader without the link's password or for an image the share lacks", async () => {
    start();
    const image = picture("image-1", 1);
    const locked = await createPictures([image], { password: "correct horse" });
    const open = await createPictures([image]);
    for (const [id, sha256] of [
      [locked.shareId, image.sha256],
      [open.shareId, "0".repeat(64)],
    ] as const) {
      const read = await shareBytesRead(async () => {
        expect((await fetch(viewerImage(id, sha256))).status).toBe(404);
      });
      expect(read).toBeLessThan(8 * 1024);
    }
  });

  test("reads nothing past a compact share's head for a reader it refuses or an image it need not send", async () => {
    start();
    const first = picture("image-1", 1, 64);
    const second = picture("image-2", 2, 64);
    const created = await createPictures([first, second]);
    const locked = await createPictures([first, second], { password: "correct horse" });
    const headBytes = (id: string) =>
      Number(/^\{"headBytes":"(\d{8})"/.exec(readFileSync(sharePath(id), "utf8"))?.[1]);
    const revalidated = await shareBytesRead(async () => {
      const response = await fetch(viewerImage(created.shareId, second.sha256), {
        headers: { "if-none-match": `"${second.sha256}"` },
      });
      expect(response.status).toBe(304);
    });
    expect(revalidated).toBe(headBytes(created.shareId));
    const refused = await shareBytesRead(async () => {
      expect((await fetch(viewerImage(locked.shareId, second.sha256))).status).toBe(404);
    });
    expect(refused).toBe(headBytes(locked.shareId));
    const sent = await shareBytesRead(async () => {
      expect((await fetch(viewerImage(created.shareId, second.sha256))).status).toBe(200);
    });
    expect(sent).toBe(headBytes(created.shareId) + JSON.stringify(second.entry.data).length);
  });

  test("closes the share file after every answer", async () => {
    start();
    const image = picture("image-1", 1);
    const created = await createPictures([image]);
    const path = sharePath(created.shareId);
    const opened = spyOn(fs, "openSync");
    const closed = spyOn(fs, "closeSync");
    try {
      const store = new ShareStore(dataDir, { clock: () => now, maxTotalBytes: 1_000_000_000 });
      opened.mockClear();
      closed.mockClear();
      store.withImages(created.shareId, (share) => share.images[0]?.read());
      expect(() =>
        store.withImages(created.shareId, () => {
          throw new Error("The answer failed.");
        }),
      ).toThrow("The answer failed.");
      writeFileSync(path, JSON.stringify(JSON.parse(readFileSync(path, "utf8")), null, 2));
      store.withImages(created.shareId, (share) => share.images[0]?.read());
      const files = opened.mock.results.flatMap((result) =>
        result.type === "return" ? [result.value] : [],
      );
      expect(files.length).toBeGreaterThanOrEqual(3);
      expect(closed.mock.calls.map(([fd]) => fd)).toEqual(files);
    } finally {
      opened.mockRestore();
      closed.mockRestore();
    }
  });

  test("reads an image from the revision it was opened at when an update lands before the read", async () => {
    start();
    const before = picture("image-1", 1);
    const after = picture("image-1", 2, 300 * 1024);
    const created = await createPictures([before]);
    const store = new ShareStore(dataDir, { clock: () => now, maxTotalBytes: 1_000_000_000 });
    const document = decodeCanvasPublicShareDocument(pictureDocument([after]));
    const bytes = store.withImages(created.shareId, (share) => {
      store.replace(created.shareId, (current) => ({ ...current, document }));
      return share.images[0]?.read();
    });
    expect(bytes?.equals(before.bytes)).toBe(true);
    expect(
      store.withImages(created.shareId, (share) => share.images[0]?.read())?.equals(after.bytes),
    ).toBe(true);
  });

  test("picks the same image whichever layout holds it when block ids and digests repeat", async () => {
    start();
    const [first, second] = [picture("image-1", 1), picture("image-2", 2)];
    // Two entries under one digest, and two designs under one block id: the
    // first entry and the first design count.
    const twin = { ...second.entry, imageRef: "image-3", sha256: first.sha256 };
    const images = [first.entry, second.entry, twin];
    const named = (imageRef: string) =>
      design({
        frames: [{ frameId: "home", title: "Home", html: '<img src="octant-asset:hero">' }],
        assets: [{ assetId: "hero", imageRef }],
      });
    const document = {
      ...documentWith([named("image-3"), named("image-2"), imageBlock("image-1")]),
      images,
    };
    const created = await create({ ...createBody(), document });
    const inFrame = await frameImage(created);
    const served = async () => ({
      viewer: await (await fetch(viewerImage(created.shareId, first.sha256))).bytes(),
      frame: await (await fetch(inFrame)).bytes(),
      otherDesign: (await fetch(inFrame.replace(first.sha256, second.sha256))).status,
    });
    const indexed = await served();
    expect(first.bytes.equals(indexed.viewer)).toBe(true);
    expect(second.bytes.equals(indexed.frame)).toBe(true);
    expect(indexed.otherDesign).toBe(404);
    storeAsEarlierVersion(created.shareId);
    expect(await served()).toEqual(indexed);
  });

  test("serves no image of a share whose document the service can no longer read", async () => {
    start();
    const image = picture("image-1", 1);
    const created = await createPictures([image]);
    const path = sharePath(created.shareId);
    // The same length, so the image's recorded range still fits.
    writeFileSync(
      path,
      readFileSync(path, "utf8").replace(
        "canvas-public-share-document",
        "canvas-public-share-DOCUMENT",
      ),
    );
    for (const restarted of [false, true]) {
      if (restarted) serve();
      expect((await fetch(`${service?.publicUrl}/s/${created.shareId}`)).status).toBe(404);
      expect((await fetch(viewerImage(created.shareId, image.sha256))).status).toBe(404);
    }
  });

  test("serves a frame only the images its own design names", async () => {
    start();
    const pictures = [picture("image-1", 1), picture("image-2", 2)] as const;
    const created = await createPictures(pictures);
    const inFrame = await frameImage(created);
    expect((await fetch(inFrame)).status).toBe(200);
    expect((await fetch(inFrame.replace(pictures[0].sha256, pictures[1].sha256))).status).toBe(404);
    expect((await fetch(inFrame.replace("/landing/", "/block-image-2/"))).status).toBe(403);
  });

  for (const ending of ["revoke", "expiry", "takedown", "expiry sweep"] as const) {
    test(`leaves no image byte on disk and answers 404 for its images after ${ending}`, async () => {
      start({ operatorToken: OPERATOR_TOKEN });
      const image = picture("image-1", 1);
      const created = await createPictures([image]);
      const inFrame = await frameImage(created);
      expect(filesNaming(image.entry.data.slice(-64))).toEqual([sharePath(created.shareId)]);
      if (ending === "revoke") expect((await revoke(created)).status).toBe(200);
      if (ending === "takedown") {
        expect(await runTakedown([created.shareId], operatorEnv())).toMatchObject({ code: 0 });
      }
      if (ending === "expiry" || ending === "expiry sweep") now += 31 * DAY_MS;
      if (ending === "expiry sweep") {
        // The sweep at start removes it before any request asks.
        serve();
        expect(filesNaming(image.entry.data.slice(-64))).toEqual([]);
      }
      expect((await fetch(viewerImage(created.shareId, image.sha256))).status).toBe(404);
      const framePath = new URL(inFrame);
      expect(
        (await fetch(`${service?.usercontentUrl}${framePath.pathname}${framePath.search}`)).status,
      ).toBe(404);
      expect(filesNaming(image.entry.data.slice(-64))).toEqual([]);
      expect((await fetch(`${service?.publicUrl}/s/${created.shareId}`)).status).toBe(410);
    });
  }

  test("a tombstone beside a surviving payload stops its images and removes them", async () => {
    start();
    const image = picture("image-1", 1);
    const created = await createPictures([image]);
    writeFileSync(
      join(dataDir, "tombstones", `${created.shareId}.json`),
      JSON.stringify({ goneAt: new Date(now).toISOString(), reason: "revoked" }),
    );
    expect((await fetch(viewerImage(created.shareId, image.sha256))).status).toBe(404);
    expect(filesNaming(image.entry.data.slice(-64))).toEqual([]);
  });

  test("replaces a share's images with its update and keeps no copy of the old ones", async () => {
    start();
    const before = picture("image-1", 1);
    const after = picture("image-1", 2);
    const created = await createPictures([before]);
    expect((await update(created, pictureDocument([after]))).status).toBe(200);
    expect((await fetch(viewerImage(created.shareId, before.sha256))).status).toBe(404);
    const response = await fetch(viewerImage(created.shareId, after.sha256));
    expect(Buffer.from(await response.arrayBuffer()).equals(after.bytes)).toBe(true);
    expect(filesNaming(before.entry.data.slice(-64))).toEqual([]);
  });

  test("opens a share the earlier version stored, serves its images, and lets its owner manage it", async () => {
    start();
    const pictures = [picture("image-1", 1), picture("image-2", 2)] as const;
    const created = await createPictures(pictures);
    storeAsEarlierVersion(created.shareId);
    const stored = readFileSync(sharePath(created.shareId), "utf8");
    expect((await fetch(created.url)).status).toBe(200);
    for (const image of pictures) {
      const response = await fetch(viewerImage(created.shareId, image.sha256));
      expect(response.status).toBe(200);
      expect(Buffer.from(await response.arrayBuffer()).equals(image.bytes)).toBe(true);
    }
    const inFrame = await frameImage(created);
    expect((await fetch(inFrame)).status).toBe(200);
    expect((await fetch(inFrame.replace(pictures[0].sha256, pictures[1].sha256))).status).toBe(404);
    // Reading never rewrites what the earlier version stored.
    expect(readFileSync(sharePath(created.shareId), "utf8")).toBe(stored);
    expect((await update(created, pictureDocument([pictures[0]]))).status).toBe(200);
    expect((await fetch(viewerImage(created.shareId, pictures[0].sha256))).status).toBe(200);
    expect((await revoke(created)).status).toBe(200);
    expect((await fetch(created.url)).status).toBe(410);
  });

  test("stores a share the earlier version still reads whole, images and text alike", async () => {
    start();
    const pictures = [picture("image-1", 1), picture("image-2", 2)] as const;
    const document = pictureDocument(pictures);
    const created = await create({ ...createBody(), document });
    // The earlier version parses the file as JSON, decodes `document`, and
    // ignores keys it does not know.
    const stored = JSON.parse(readFileSync(sharePath(created.shareId), "utf8")) as {
      document: unknown;
      revision: number;
      passwordHash: string | null;
      byteLength: number;
    };
    expect(decodeCanvasPublicShareDocument(stored.document)).toEqual(
      decodeCanvasPublicShareDocument(document),
    );
    expect(stored).toMatchObject({ revision: 1, passwordHash: null });
    for (const image of pictures) {
      const response = await fetch(viewerImage(created.shareId, image.sha256));
      expect(Buffer.from(await response.arrayBuffer()).equals(image.bytes)).toBe(true);
    }
  });

  test("counts a share's image bytes once toward the storage cap, also after a restart", async () => {
    const image = picture("image-1", 1);
    const maxTotalBytes = Math.floor(image.entry.data.length * 1.9);
    start({ maxTotalBytes });
    const created = await createPictures([image]);
    const refusedStatus = async () =>
      (
        await fetch(`${service?.publicUrl}/api/v1/shares`, {
          method: "POST",
          body: JSON.stringify({ ...createBody(), document: pictureDocument([image]) }),
        })
      ).status;
    expect(await refusedStatus()).toBe(503);
    serve({ maxTotalBytes });
    expect(await refusedStatus()).toBe(503);
    expect(statSync(sharePath(created.shareId)).size).toBeLessThan(
      image.entry.data.length + 16 * 1024,
    );
    // An update without images gives their room back, and so does a revoke.
    expect((await update(created, documentWith([heading]))).status).toBe(200);
    const second = await createPictures([image]);
    expect(await refusedStatus()).toBe(503);
    expect((await revoke(second)).status).toBe(200);
    await createPictures([image]);
  });

  test("gives every reader whole images while the owner updates and then revokes the link", async () => {
    start();
    const pictures = [picture("image-1", 1), picture("image-1", 2, 300 * 1024)] as const;
    const created = await createPictures([pictures[0]]);
    let revoked = false;
    const reader = async (image: Picture) => {
      const seen = new Set<number>();
      for (let read = 0; read < 30; read += 1) {
        const startedAfterRevoke = revoked;
        const response = await fetch(viewerImage(created.shareId, image.sha256));
        const body = Buffer.from(await response.arrayBuffer());
        seen.add(response.status);
        if (response.status === 200) {
          expect(startedAfterRevoke).toBe(false);
          expect(body.equals(image.bytes)).toBe(true);
        } else expect(response.status).toBe(404);
      }
      return seen;
    };
    const writer = async () => {
      for (let write = 1; write <= 12; write += 1) {
        const next = pictures[write % 2] ?? pictures[0];
        expect((await update(created, pictureDocument([next]))).status).toBe(200);
      }
      expect((await revoke(created)).status).toBe(200);
      revoked = true;
    };
    const [, ...seen] = await Promise.all([
      writer(),
      ...pictures.flatMap((image) => [reader(image), reader(image), reader(image)]),
    ]);
    expect(seen.some((statuses) => statuses.has(200))).toBe(true);
    for (const image of pictures) {
      expect((await fetch(viewerImage(created.shareId, image.sha256))).status).toBe(404);
      expect(filesNaming(image.entry.data.slice(-64))).toEqual([]);
    }
  });

  test("keeps the published images and none of the new ones when an update cannot be written", async () => {
    start();
    const [kept, refused] = [picture("image-1", 1), picture("image-1", 2)];
    const created = await createPictures([kept]);
    const renaming = spyOn(fs, "renameSync").mockImplementation(() => {
      throw new Error("No space left on the device.");
    });
    try {
      expect((await update(created, pictureDocument([refused]))).status).toBe(503);
    } finally {
      renaming.mockRestore();
    }
    expect(filesNaming(refused.entry.data.slice(-64))).toEqual([]);
    expect((await fetch(viewerImage(created.shareId, kept.sha256))).status).toBe(200);
  });

  test("removes an unfinished write's image bytes at the next start and keeps the finished share", async () => {
    start();
    const kept = picture("image-1", 1);
    const unfinished = picture("image-1", 2);
    const created = await createPictures([kept]);
    // What a stop between the temporary write and its rename leaves behind.
    writeFileSync(
      `${sharePath(created.shareId)}.0123456789ab.tmp`,
      JSON.stringify({ document: pictureDocument([unfinished]) }),
    );
    writeFileSync(join(dataDir, "shares", "operator-notes.tmp"), "not the service's file");
    serve();
    expect(readdirSync(join(dataDir, "shares")).sort()).toEqual(
      [`${created.shareId}.json`, "operator-notes.tmp"].sort(),
    );
    expect((await fetch(viewerImage(created.shareId, kept.sha256))).status).toBe(200);
  });

  test("never misreads an image when its share file was reformatted, resized or truncated by hand", async () => {
    start();
    const image = picture("image-1", 1);
    const created = await createPictures([image]);
    const path = sharePath(created.shareId);
    const whole = readFileSync(path, "utf8");
    const served = async () => {
      const response = await fetch(viewerImage(created.shareId, image.sha256));
      return response.status === 200 ? image.bytes.equals(await response.bytes()) : response.status;
    };
    const from = Number(/"start":(\d+)/.exec(whole)?.[1]);
    // A range past the end, a longer document, and a reformatted file are read whole.
    writeFileSync(
      path,
      whole.replace(`"start":${String(from)}`, `"start":${"9".repeat(String(from).length)}`),
    );
    expect(await served()).toBe(true);
    writeFileSync(path, whole.replace("Quarterly plan", "Quarterly plan, longer"));
    expect(await served()).toBe(true);
    writeFileSync(path, JSON.stringify(JSON.parse(whole), null, 2));
    expect(await served()).toBe(true);
    // A range inside the file that is not a whole quoted text is no image.
    writeFileSync(path, whole.replace(`"start":${String(from)}`, `"start":${String(from - 1)}`));
    expect(await served()).toBe(404);
    // A truncated file is no share at all.
    writeFileSync(path, whole.slice(0, -100_000));
    expect(await served()).toBe(404);
  });

  test("refuses image addresses whose id or digest is not one the service mints", async () => {
    start();
    const image = picture("image-1", 1);
    const created = await createPictures([image]);
    // A share file elsewhere that a path in the id would reach.
    writeFileSync(join(dataDir, "outside.json"), readFileSync(sharePath(created.shareId)));
    for (const id of ["..%2foutside", "%2e%2e%2foutside", "..", `${created.shareId}%00`]) {
      expect((await fetch(viewerImage(id, image.sha256))).status).toBe(404);
      expect(
        (await fetch(`${service?.usercontentUrl}/f/${id}/landing/images/${image.sha256}?t=x`))
          .status,
      ).toBe(404);
    }
    for (const digest of ["..%2f..%2fframe-key", image.sha256.toUpperCase(), "0"]) {
      expect((await fetch(viewerImage(created.shareId, digest))).status).toBe(404);
    }
    writeFileSync(join(dataDir, "shares", "short.json"), readFileSync(sharePath(created.shareId)));
    const store = new ShareStore(dataDir, { clock: () => now, maxTotalBytes: 1_000_000_000 });
    for (const id of ["../outside", "../shares/short", "short"]) {
      expect(store.withImages(id, () => "read")).toBeUndefined();
    }
  });
});

describe("share configuration", () => {
  test("refuses equal public and user-content origins", () => {
    const result = readShareConfig({
      OCTANT_SHARE_DATA_DIR: "/tmp/x",
      OCTANT_SHARE_PUBLIC_ORIGIN: "https://canvas.example.test",
      OCTANT_SHARE_USERCONTENT_ORIGIN: "https://canvas.example.test/",
    });
    expect(result.status).toBe("refused");
  });

  test("refuses an invalid port and a missing data directory", () => {
    expect(
      readShareConfig({ OCTANT_SHARE_DATA_DIR: "/tmp/x", OCTANT_SHARE_PORT: "nope" }).status,
    ).toBe("refused");
    expect(readShareConfig({}).status).toBe("refused");
  });

  test("defaults to loopback listeners and derives matching origins", () => {
    const result = readShareConfig({ OCTANT_SHARE_DATA_DIR: "/tmp/x" });
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.config.publicOrigin).toBe("http://127.0.0.1:4100");
      expect(result.config.usercontentOrigin).toBe("http://127.0.0.1:4101");
      expect(result.config.maxTotalBytes).toBe(5 * 1024 * 1024 * 1024);
    }
  });
});

describe("design frame pages", () => {
  test("names each carried image by its address however often the frame shows it, and draws nothing a comment names", () => {
    const image = {
      imageRef: "image-1",
      mediaType: "image/png",
      byteLength: 12,
      sha256: "a".repeat(64),
      data: "iVBORw0KGgoBAgME",
    } as const;
    const address = () => "/f/share/landing/images/aaa?t=token";
    // A frame naming one image a hundred times, under a dozen asset ids.
    const aliases = Array.from({ length: 12 }, (_, index) => `alias-${String(index)}`);
    const page = renderDesignFramePage(
      design({
        schemaVersion: 30,
        frames: [
          {
            frameId: "home",
            title: "Home",
            html:
              '<img src="octant-asset:hero" alt="">'.repeat(100) +
              aliases.map((id) => `<img src="octant-asset:${id}" alt="">`).join("") +
              '<!-- <img src="octant-asset:hero" alt=""> -->',
          },
        ],
        styles: ".hero { background: url(octant-asset:hero); } /* url(octant-asset:hero) */",
        assets: [
          { assetId: "hero", imageRef: "image-1" },
          ...aliases.map((assetId) => ({ assetId, imageRef: "image-1" })),
        ],
      }) as never,
      [image as never],
      address,
    );
    expect(page.split(address()).length - 1).toBe(113);
    expect(page.length).toBeLessThan(16 * 1024);
    expect(page).not.toContain(image.data);
    expect(page).toContain('<!-- <img src="octant-asset:hero" alt=""> -->');
    expect(page).toContain("/* url(octant-asset:hero) */");
  });

  test("draws a design and the page round it in the app's default theme, light and dark", () => {
    const page = renderDesignFramePage(
      design({
        schemaVersion: 30,
        theme: "workspace",
        frames: [{ frameId: "home", title: "Home", html: "<p>Sales</p>" }],
      }) as never,
      [],
      () => "",
    );
    for (const scheme of ["light", "dark"] as const) {
      const tokens = new Map<string, string>(defaultWorkspaceFrameTheme(scheme).tokens);
      expect(page).toContain(`--oct-bg: ${tokens.get("--oct-bg")};`);
      expect(VIEWER_CSS).toContain(`--bg: ${tokens.get("--oct-bg")};`);
      expect(VIEWER_CSS).toContain(`--fg: ${tokens.get("--oct-fg")};`);
    }
    expect(VIEWER_CSS).not.toMatch(/@import|url\(|@font-face/);
  });

  test("draws a design's chart series in the app's colours, blue first, and none in the held orange", () => {
    const page = renderDesignFramePage(
      design({
        schemaVersion: 30,
        theme: "workspace",
        frames: [{ frameId: "home", title: "Home", html: "<p>Sales</p>" }],
      }) as never,
      [],
      () => "",
    );
    // Light, then dark under the scheme query.
    expect(page).toContain("--oct-series-1: #1e5fae;");
    expect(page).toContain("--oct-series-2: #8a6d0f;");
    expect(page).toContain("--oct-series-1: #74b0f3;");
    expect(page).toContain("--oct-series-2: #d9bd54;");
    expect(page).not.toMatch(/--oct-series-\d: (?:#a86400|#e0a23c);/);
  });

  test("draws a share's look from its own stylesheet, its faces from this service, and its themed frames in it", async () => {
    start();
    const look = canvasLookDesignSystem("editorial", "dark")?.brand ?? {};
    const brandDesign = design({
      blockId: "brand",
      schemaVersion: 35,
      theme: "brand",
      brand: {
        "color-scheme": "light",
        "color-primary": "#0f766e",
        "font-body": "Geist, sans-serif",
      },
    });
    const themedDesign = design({ blockId: "themed", schemaVersion: 35, theme: "workspace" });
    const body = createBody([heading, themedDesign, brandDesign]);
    const created = await create({ ...body, document: { ...body.document, look } });

    const viewer = await fetch(created.url);
    expect(viewer.headers.get("content-security-policy")).toContain("font-src 'self';");
    const html = await viewer.text();
    expect(html).toContain(`<link rel="stylesheet" href="/s/${created.shareId}/look.css">`);

    const sheet = await fetch(`${service?.publicUrl}/s/${created.shareId}/look.css`);
    expect(sheet.status).toBe(200);
    expect(sheet.headers.get("content-type")).toBe("text/css; charset=utf-8");
    const css = await sheet.text();
    expect(css).toContain("color-scheme: dark;");
    expect(css).toContain("--oct-bg: #17130f;");
    expect(css).toContain("--bg: var(--oct-bg);");
    expect(css).toContain('src: url("/static/fonts/fraunces-latin-wght-normal.woff2")');
    expect(css).not.toContain("url(http");

    const face = await fetch(`${service?.publicUrl}/static/fonts/fraunces-latin-wght-normal.woff2`);
    expect(face.status).toBe(200);
    expect(face.headers.get("content-type")).toBe("font/woff2");
    expect(new Uint8Array(await face.arrayBuffer()).slice(0, 4)).toEqual(
      new Uint8Array([0x77, 0x4f, 0x46, 0x32]),
    );
    expect((await fetch(`${service?.publicUrl}/static/fonts/..%2Fpackage.json`)).status).toBe(404);
    expect((await fetch(`${service?.publicUrl}/static/fonts/other.woff2`)).status).toBe(404);

    const frames = [...html.matchAll(/<iframe[^>]*src="([^"]+)"/g)].map((match) =>
      (match[1] ?? "").replace(/&amp;/g, "&"),
    );
    expect(frames).toHaveLength(2);
    const themed = await fetch(frames[0] ?? "");
    const usercontent = new URL(frames[0] ?? "").origin;
    expect(themed.headers.get("content-security-policy")).toContain(
      `font-src data: ${usercontent}/f/fonts/;`,
    );
    const themedPage = await themed.text();
    expect(themedPage).toContain("color-scheme: dark;");
    expect(themedPage).toContain("--oct-bg: #17130f;");
    expect(themedPage).toContain(
      `src: url("${usercontent}/f/fonts/fraunces-latin-wght-normal.woff2")`,
    );
    const brandPage = await (await fetch(frames[1] ?? "")).text();
    expect(brandPage).toContain("color-scheme: light;");
    expect(brandPage).toContain("--oct-accent: #0f766e;");
    expect(brandPage).toContain("geist-latin-wght-normal.woff2");
    expect(brandPage).not.toContain(
      "html { color-scheme: light; background: white; color: black; }",
    );

    // A running themed design draws the look's colours under its own policy.
    const runningBody = createBody([
      design({ blockId: "proto", schemaVersion: 35, theme: "workspace", runsScript: true }),
    ]);
    const running = await create({ ...runningBody, document: { ...runningBody.document, look } });
    const runningHtml = await (await fetch(`${running.url}?run=proto`)).text();
    const runningSrc = (/<iframe[^>]*src="([^"]+)"/.exec(runningHtml)?.[1] ?? "").replace(
      /&amp;/g,
      "&",
    );
    const runningFrame = await fetch(runningSrc);
    expect(runningFrame.headers.get("content-security-policy")).toContain("font-src data:;");
    expect(runningFrame.headers.get("content-security-policy")).toContain("allow-scripts");
    const runningPage = await runningFrame.text();
    expect(runningPage).toContain("--oct-bg: #17130f;");
    expect(runningPage).not.toContain("@font-face");

    const frameFace = await fetch(`${usercontent}/f/fonts/geist-latin-wght-normal.woff2`);
    expect(frameFace.status).toBe(200);
    expect(frameFace.headers.get("access-control-allow-origin")).toBe("*");

    // A protected share's look answers only to a reader holding its grant.
    const lockedBody = createBody([heading], { password: "fixture-password" });
    const locked = await create({ ...lockedBody, document: { ...lockedBody.document, look } });
    expect((await fetch(`${service?.publicUrl}/s/${locked.shareId}/look.css`)).status).toBe(404);

    const plainShare = await create();
    expect(await (await fetch(plainShare.url)).text()).not.toContain("look.css");
    expect((await fetch(`${service?.publicUrl}/s/${plainShare.shareId}/look.css`)).status).toBe(
      404,
    );
  });

  test("honors each frame's custom viewport dimensions for static and running mixed-size shared designs", async () => {
    start();
    const mixedFrames = [
      {
        frameId: "phone",
        title: "Phone",
        customSize: { width: 390, height: 844 },
        html: '<h1>Mobile</h1><a href="#desktop">Desktop</a>',
      },
      {
        frameId: "desktop",
        title: "Desktop",
        customSize: { width: 1440, height: 900 },
        html: '<h1>Desktop</h1><a href="#phone">Mobile</a>',
      },
    ];

    const staticShare = await create(
      createBody([design({ schemaVersion: 32, size: "desktop", frames: mixedFrames })]),
    );
    const staticHtml = await (await fetch(staticShare.url)).text();
    const staticIframes = [...staticHtml.matchAll(/<iframe[^>]*>/g)].map((m) => m[0]);
    expect(staticIframes).toHaveLength(2);
    expect(staticIframes[0]).toContain('width="390" height="844"');
    expect(staticIframes[0]).toContain("&amp;f=phone");
    expect(staticIframes[1]).toContain('width="1440" height="900"');
    expect(staticIframes[1]).toContain("&amp;f=desktop");

    const desktopSrc = (/src="([^"]+)"/.exec(staticIframes[1] ?? "")?.[1] ?? "").replace(
      /&amp;/g,
      "&",
    );
    const desktopRes = await fetch(desktopSrc);
    expect(desktopRes.status).toBe(200);
    const desktopPage = await desktopRes.text();
    expect(desktopPage).toContain('content="width=1440"');
    expect(desktopPage).toContain('<div class="octant-frame" id="desktop" data-start>');
    expect(desktopPage).toContain('<div class="octant-frame" id="phone">');
    expect(desktopPage).not.toContain('id="phone" data-start');

    const runningShare = await create(
      createBody([
        design({ schemaVersion: 32, size: "desktop", runsScript: true, frames: mixedFrames }),
      ]),
    );
    const runningDesktopHtml = await (
      await fetch(`${runningShare.url}?run=landing&frame=desktop`)
    ).text();
    const runningIframe = /<iframe[^>]*>/.exec(runningDesktopHtml)?.[0] ?? "";
    expect(runningIframe).toContain('width="1440" height="900"');
    expect(runningIframe).toContain("&amp;f=desktop");
  });

  test("refuses non-loopback fallback origins, brackets IPv6 loopback, and validates frame tokens before disk reads", async () => {
    start();
    expect(
      readShareConfig({
        OCTANT_SHARE_DATA_DIR: dataDir,
        OCTANT_SHARE_HOST: "0.0.0.0",
      }),
    ).toMatchObject({ status: "refused" });
    expect(
      readShareConfig({
        OCTANT_SHARE_DATA_DIR: dataDir,
        OCTANT_SHARE_HOST: "::1",
        OCTANT_SHARE_PORT: "4100",
        OCTANT_SHARE_USERCONTENT_PORT: "4101",
      }),
    ).toMatchObject({
      status: "ok",
      config: {
        publicOrigin: "http://[::1]:4100",
        usercontentOrigin: "http://[::1]:4101",
      },
    });

    // Rightmost X-Forwarded-For entry wins when trustProxy is enabled.
    const req = new Request("https://share.example/s/abc", {
      headers: { "x-forwarded-for": "1.2.3.4, 198.51.100.7" },
    });
    expect(clientAddress(req, "127.0.0.1", true)).toBe("198.51.100.7");
    expect(clientAddress(req, "127.0.0.1", false)).toBe("127.0.0.1");

    // RateLimiter caps tracked windows fail-closed.
    let clock = START;
    const limiter = new RateLimiter(() => clock);
    for (let index = 0; index < 10_000; index += 1) {
      expect(limiter.allow("view", `client-${String(index)}`)).toBe(true);
    }
    expect(limiter.allow("view", "client-overflow")).toBe(false);
    clock += 61_000;
    expect(limiter.allow("view", "client-overflow")).toBe(true);

    // Frame requests with malformed or missing tokens return 403 without reading the share file.
    const created = await create(createBody([design()]));
    const spy = spyOn(fs, "readFileSync");
    try {
      const bad = await fetch(`${service?.usercontentUrl}/f/${created.shareId}/landing?t=bad`);
      expect(bad.status).toBe(403);
      expect(spy.mock.calls.some(([path]) => String(path).includes(join(dataDir, "shares")))).toBe(
        false,
      );
    } finally {
      spy.mockRestore();
    }

    // Expired reports are swept along with expired tombstones.
    const store = new ShareStore(dataDir, { clock: () => now, maxTotalBytes: 10 * 1024 * 1024 });
    store.addReport({ shareId: created.shareId, reason: "spam", detail: "old report" });
    expect(readdirSync(join(dataDir, "reports")).length).toBeGreaterThanOrEqual(1);
    now += 91 * DAY_MS;
    store.sweep();
    expect(readdirSync(join(dataDir, "reports")).length).toBe(0);
  });

  test("renders a shared map block as an offline SVG projection with stops and routes tables", async () => {
    start();
    const created = await create(
      createBody([
        {
          blockId: "kyoto-map",
          schemaVersion: 34,
          kind: "map",
          title: "Two days in Kyoto",
          markers: [
            { markerId: "m1", label: "Fushimi Inari", lat: 34.9671, lng: 135.7727, order: 1 },
            { markerId: "m2", label: "Kiyomizu-dera", lat: 34.9949, lng: 135.785, order: 2 },
          ],
          routes: [
            {
              routeId: "r1",
              label: "Day 1 walk",
              markerIds: ["m1", "m2"],
              distanceLabel: "4.2 km",
            },
          ],
        },
      ]),
    );
    const page = await fetch(`${service?.publicUrl}/s/${created.shareId}`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('class="map-svg"');
    expect(html).toContain("Fushimi Inari");
    expect(html).toContain("Day 1 walk");
    expect(html).toContain("4.2 km");
    expect(html).not.toContain("openstreetmap.org");
  });

  test("draws a shared whiteboard without script, with its notes as a list under it", async () => {
    start();
    const created = await create(
      createBody([
        {
          blockId: "retro",
          schemaVersion: 45,
          kind: "whiteboard",
          title: "Sprint retro",
          items: [
            { itemId: "kept", type: "note", text: "Pairing on reviews", x: 20, y: 48 },
            {
              itemId: "goal",
              type: "shape",
              shape: "diamond",
              x: 400,
              y: 60,
              width: 160,
              height: 120,
            },
          ],
          connectors: [{ connectorId: "next", from: "kept", to: "goal", label: "leads to" }],
          sections: [
            {
              sectionId: "well",
              label: "Went well",
              x: 0,
              y: 0,
              width: 220,
              height: 240,
              tone: "success",
            },
          ],
        },
      ]),
    );
    const page = await fetch(`${service?.publicUrl}/s/${created.shareId}`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('class="wb-svg"');
    expect(html).toContain('class="wb-section wb-tone-success"');
    expect(html).toContain("Pairing on reviews");
    expect(html).toContain("leads to");
    expect(html).toContain("Went well");
    expect(html).not.toContain("<marker");
  });

  test("draws a picture on a whiteboard from the share's own address, once, with its alt text in the list", async () => {
    start();
    const pixel = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
      "base64",
    );
    const image = {
      imageRef: "image-1",
      mediaType: "image/png",
      byteLength: pixel.byteLength,
      sha256: createHash("sha256").update(pixel).digest("hex"),
      data: pixel.toString("base64"),
    };
    const body = createBody([
      {
        blockId: "sketch",
        schemaVersion: 37,
        kind: "image",
        alt: "A sketch of the sign-up screen",
        imageRef: "image-1",
      },
      {
        blockId: "flow",
        schemaVersion: 51,
        kind: "whiteboard",
        title: "Sign-up flow",
        items: [
          { itemId: "start", type: "note", text: "Open the app", x: 20, y: 20 },
          {
            itemId: "screen",
            type: "image",
            imageBlockId: "sketch",
            x: 300,
            y: 20,
            width: 320,
            height: 200,
          },
        ],
        connectors: [{ connectorId: "to-screen", from: "start", to: "screen" }],
      },
    ]);
    const created = await create({ ...body, document: { ...body.document, images: [image] } });
    const html = await (await fetch(created.url)).text();
    expect(html).toContain('class="wb-picture-frame"');
    expect(html).toMatch(
      /<image href="[^"]+" x="300" y="20" width="320" height="200" preserveAspectRatio="xMidYMid meet"><title>A sketch of the sign-up screen<\/title><\/image>/,
    );
    expect(html).toContain("Image: A sketch of the sign-up screen");
    expect(html).toContain("Open the app \u2192 Image: A sketch of the sign-up screen");
    // A picture draws below the connectors and notes, so it never covers one.
    expect(html.indexOf('class="wb-picture-frame"')).toBeLessThan(
      html.indexOf('class="wb-connector'),
    );
    expect(html.indexOf('class="wb-connector')).toBeLessThan(html.indexOf('class="wb-note'));
    // The board draws the image block it places; the page does not draw it again.
    expect(html).not.toContain('<img src="');
  });

  test("draws a finished document's header, contents, numbered captions, and notes", async () => {
    start();
    const blocks = [
      { blockId: "summary", schemaVersion: 1, kind: "heading", level: 2, text: "Summary" },
      {
        blockId: "intro",
        schemaVersion: 1,
        kind: "rich-text",
        text: "Costs fell (Table 1).[1]",
      },
      { blockId: "detail", schemaVersion: 1, kind: "heading", level: 3, text: "Costs" },
      {
        blockId: "costs",
        schemaVersion: 1,
        kind: "table",
        columns: [{ id: "region", label: "Region", type: "text" }],
        rows: [["North"]],
      },
    ];
    const created = await create({
      ...createBody(),
      document: {
        ...documentWith(blocks),
        document: {
          subtitle: "What changed & why",
          byline: "Operations",
          date: "2026-10-04",
          status: { label: "Draft", tone: "info" },
          contents: true,
          figures: [{ blockId: "costs", label: "Table 1", caption: "Cost per parcel" }],
          notes: [{ number: 1, text: "At constant exchange rates." }],
        },
      },
    });
    const html = await (await fetch(`${service?.publicUrl}/s/${created.shareId}`)).text();
    expect(html).toContain('<p class="subtitle">What changed &amp; why</p>');
    expect(html).toContain("<span>Operations · 4 October 2026</span>");
    expect(html).toContain('<span class="status tone-info">Draft</span>');
    expect(html).toContain('<a href="#summary">Summary</a>');
    expect(html).toContain('<li class="depth-1"><a href="#detail">Costs</a></li>');
    expect(html).toContain('<p class="caption"><strong>Table 1.</strong> Cost per parcel</p>');
    expect(html).toContain('<li value="1">At constant exchange rates.</li>');
    // The contents come before the first block, and the notes after the last.
    expect(html.indexOf('class="contents"')).toBeLessThan(html.indexOf('id="summary"'));
    expect(html.indexOf('class="notes"')).toBeGreaterThan(html.indexOf('id="costs"'));
  });
});

describe("shared decks", () => {
  const metric = (blockId: string, value: number) => ({
    blockId,
    schemaVersion: 37,
    kind: "metric",
    label: "Annual revenue",
    value,
  });
  const slides = {
    blockId: "slides",
    schemaVersion: 37,
    kind: "design",
    title: "Slides",
    size: "slide",
    frames: [
      {
        frameId: "intro",
        title: "Intro",
        html: '<section class="oct-slide"><h1>Q4</h1></section>',
      },
      {
        frameId: "close",
        title: "Close",
        html: '<section class="oct-slide"><h1>Thanks</h1></section>',
      },
    ],
  };
  const deck = {
    blockId: "review",
    schemaVersion: 37,
    kind: "deck",
    title: "Quarter in review",
    header: "Platform review",
    footer: "Octant",
    slides: [
      { slideId: "s1", blockId: "slides", frameId: "intro" },
      {
        slideId: "s2",
        blockId: "arr",
        title: "Revenue doubled",
        takeaway: "Twelve million a year.",
        layout: "big-number",
      },
      { slideId: "s3", blockId: "slides", frameId: "close" },
    ],
  };

  test("draws a deck without script: every slide in order, each opened alone by its link", async () => {
    start();
    const created = await create(createBody([slides, metric("arr", 12), deck]));
    const html = await (await fetch(created.url)).text();
    expect(html.toLowerCase()).not.toContain("<script");
    // The list names each slide and links to it; the stage draws them in order.
    expect(html).toContain('<a href="#review--s1">Intro</a>');
    expect(html).toContain('<a href="#review--s2">Revenue doubled</a>');
    expect(html).toContain('<a class="run-link" href="#review--s1">Present</a>');
    const order = ["review--s1", "review--s2", "review--s3"].map((id) =>
      html.indexOf(`<section class="deck-slide" id="${id}"`),
    );
    expect(order.every((at) => at > 0)).toBe(true);
    expect(order).toEqual(order.toSorted((a, b) => a - b));
    // A design slide is its frame, drawn at 1920 by 1080 in an empty sandbox.
    expect(html).toMatch(
      /<iframe class="deck-slide__picture" title="Slides — Intro" src="[^"]+" sandbox="" referrerpolicy="no-referrer" width="1920" height="1080">/,
    );
    // A typed slide is its block in its layout, with the deck's header and footer.
    expect(html).toContain('class="deck-slide__sheet deck-layout-big-number"');
    expect(html).toContain('<p class="deck-slide__header">Platform review</p>');
    expect(html).toContain('<h3 class="deck-slide__title">Revenue doubled</h3>');
    expect(html).toContain('<p class="deck-slide__takeaway">Twelve million a year.</p>');
    expect(html).toContain("<span>Octant</span><span>2 / 3</span>");
    // Each slide links to its neighbours and back to the list.
    expect(html).toContain('<a rel="prev" href="#review--s1">Previous</a>');
    expect(html).toContain('<a rel="next" href="#review--s3">Next</a>');
    expect(html).toContain('<a href="#review">All slides</a>');
    const css = await (await fetch(`${service?.publicUrl}/static/viewer.css`)).text();
    expect(css).toContain(
      ".deck-stage:has(.deck-slide:target) .deck-slide:not(:target) { display: none; }",
    );
    // A public link moves between slides without motion; only a build enters,
    // and only for a reader who has not asked for less motion.
    expect(css).not.toContain("transition");
    const motion = css.indexOf("@media (prefers-reduced-motion: no-preference)");
    expect(motion).toBeGreaterThan(0);
    expect(css.indexOf("animation")).toBeGreaterThan(motion);
  });

  test("steps through a slide's builds by its links, without script", async () => {
    start();
    const system = {
      blockId: "system",
      schemaVersion: 37,
      kind: "diagram",
      nodes: [
        { nodeId: "web", label: "Web" },
        { nodeId: "api", label: "API" },
      ],
      edges: [{ edgeId: "web-api", source: "web", target: "api" }],
    };
    const built = {
      ...deck,
      slides: [
        {
          slideId: "s1",
          blockId: "slides",
          frameId: "intro",
          builds: [{ anchor: "headline", entrance: "fade" }],
        },
        {
          slideId: "s2",
          blockId: "system",
          title: "How a request travels",
          builds: [{ anchor: "web" }, { anchor: "api", entrance: "rise" }],
        },
        { slideId: "s3", blockId: "slides", frameId: "close" },
      ],
    };
    const withAnchor = {
      ...slides,
      frames: slides.frames.map((frame) =>
        frame.frameId === "intro"
          ? {
              ...frame,
              html: '<section class="oct-slide"><h1 data-octant-id="headline">Q4</h1></section>',
            }
          : frame,
      ),
    };
    const created = await create(createBody([withAnchor, system, built]));
    const html = await (await fetch(created.url)).text();
    expect(html.toLowerCase()).not.toContain("<script");
    // The slide's own address is its start; each build is a mark the address names.
    expect(html).toContain('<i class="deck-step" id="review--s2~1" data-step="1"></i>');
    expect(html).toContain('<i class="deck-step" id="review--s2~2" data-step="2"></i>');
    // Each element arrives with its build, the edge once both its ends are shown.
    expect(html).toContain('<li data-build="1" data-entrance="appear">Web</li>');
    expect(html).toContain('<li data-build="2" data-entrance="rise">API</li>');
    expect(html).toContain('<li data-build="2" data-entrance="rise">Web → API</li>');
    // Next takes the next build, then the next slide; Previous takes one back,
    // then shows the slide before finished.
    expect(html).toContain(
      '<nav class="deck-nav" data-step="0" aria-label="Slide 2"><a rel="prev" href="#review--s1~1">Previous</a>',
    );
    expect(html).toContain(
      '<span class="deck-nav__build">Build 1 of 2</span><a rel="next" href="#review--s2~2">Next</a>',
    );
    expect(html).toContain(
      '<span class="deck-nav__build">Build 2 of 2</span><a rel="next" href="#review--s3">Next</a>',
    );
    // A design slide is a static frame for each build, and the finished one by default.
    const frames = [
      ...html.matchAll(/<iframe class="deck-slide__picture deck-frame-step[^>]*>/g),
    ].map((match) => match[0]);
    expect(frames).toHaveLength(2);
    expect(frames[1]).toContain("deck-frame-final");
    // Every build's page loads with the page: its address is signed for
    // FRAME_TOKEN_TTL_MS in tokens.ts (ten minutes), and stepping changes only the fragment,
    // so a page deferred until the reader stepped to it could meet an expired
    // token and draw a refusal in the slide.
    for (const frame of frames) expect(frame).not.toContain("loading=");
    const stepZero = (/src="([^"]+)"/.exec(frames[0] ?? "")?.[1] ?? "").replace(/&amp;/g, "&");
    expect(stepZero).toContain("&slide=s1&step=0");
    const page = await (await fetch(stepZero)).text();
    expect(page).toContain('<html data-octant-step="0">');
    expect(page).toContain('[data-octant-id="headline"] { visibility: hidden; animation: none; }');
    // A step the slide does not have draws the frame finished.
    const beyond = await (await fetch(stepZero.replace("&step=0", "&step=5"))).text();
    expect(beyond).not.toContain("data-octant-step");
    const css = await (await fetch(`${service?.publicUrl}/static/viewer.css`)).text();
    expect(css).toContain(
      '.deck-step[data-step="1"]:target ~ .deck-slide__canvas :is([data-build="2"], [data-build="3"], [data-build="4"], [data-build="5"], [data-build="6"], [data-build="7"], [data-build="8"], [data-build="9"], [data-build="10"], [data-build="11"], [data-build="12"]) { visibility: hidden; }',
    );
    expect(css).toContain(".deck-slide:target [data-build] { visibility: hidden; }");
  });

  test("lays a design slide out at its own size, fitted whole and centred on the slide", async () => {
    start();
    const phone = {
      blockId: "app",
      schemaVersion: 37,
      kind: "design",
      title: "App",
      size: "phone",
      frames: [{ frameId: "home", title: "Home", html: "<h1>Home</h1>" }],
    };
    const created = await create(
      createBody([
        slides,
        phone,
        {
          ...deck,
          slides: [
            { slideId: "s1", blockId: "slides", frameId: "intro" },
            { slideId: "s2", blockId: "app", frameId: "home" },
          ],
        },
      ]),
    );
    const html = await (await fetch(created.url)).text();
    expect(html).toMatch(
      /<iframe class="deck-slide__picture deck-fit-390x844" title="App — Home" src="[^"]+" sandbox="" referrerpolicy="no-referrer" width="390" height="844">/,
    );
    // A slide at the slide's own size is drawn as before.
    expect(html).toMatch(
      /<iframe class="deck-slide__picture" title="Slides — Intro"[^>]+width="1920" height="1080">/,
    );
    expect(html).toContain(`<link rel="stylesheet" href="/s/${created.shareId}/slides.css">`);
    const sheet = await fetch(`${service?.publicUrl}/s/${created.shareId}/slides.css`);
    expect(sheet.headers.get("content-type")).toBe("text/css; charset=utf-8");
    // Held by its height: about 499 by 1080, centred across 1920.
    expect(await sheet.text()).toContain(
      ".deck-slide__picture.deck-fit-390x844 { width: 390px; height: 844px; left: 37.003851%; top: 0%; scale: calc(tan(atan2(100cqw, 1920px)) * 1.279621); }",
    );

    // A deck of slides at the slide's own size links no such sheet.
    const plain = await create(createBody([slides, metric("arr", 12), deck]));
    expect(await (await fetch(plain.url)).text()).not.toContain("slides.css");
    expect((await fetch(`${service?.publicUrl}/s/${plain.shareId}/slides.css`)).status).toBe(404);
  });

  test("shows a slide that runs script as its still, and runs only that slide after Run", async () => {
    start();
    const pixel = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
      "base64",
    );
    const still = {
      imageRef: "image-1",
      mediaType: "image/png",
      byteLength: pixel.byteLength,
      sha256: createHash("sha256").update(pixel).digest("hex"),
      data: pixel.toString("base64"),
    };
    const orbit = {
      blockId: "orbit",
      schemaVersion: 52,
      kind: "design",
      title: "Orbit",
      size: "slide",
      runsScript: true,
      frames: [
        {
          frameId: "scene",
          title: "Scene",
          html: '<p id="count">0</p><script>document.body.dataset.ready = "yes";</script>',
        },
      ],
    };
    const talk = {
      ...deck,
      slides: [
        { slideId: "s1", blockId: "slides", frameId: "intro" },
        { slideId: "s2", blockId: "orbit", frameId: "scene", still: "image-1" },
      ],
    };
    // The page around the deck links within itself too: a contents list, and
    // another deck, of two slides as every deck is, showing a design of its
    // own, since a block is placed once.
    const extra = {
      blockId: "extra",
      schemaVersion: 37,
      kind: "design",
      title: "Extra",
      size: "slide",
      frames: [
        { frameId: "one", title: "One", html: '<section class="oct-slide"><h1>One</h1></section>' },
        { frameId: "two", title: "Two", html: '<section class="oct-slide"><h1>Two</h1></section>' },
      ],
    };
    const aside = {
      blockId: "aside",
      schemaVersion: 37,
      kind: "deck",
      title: "Aside",
      slides: [
        { slideId: "s8", blockId: "extra", frameId: "one" },
        { slideId: "s9", blockId: "extra", frameId: "two" },
      ],
    };
    const body = createBody([
      { blockId: "opening", schemaVersion: 1, kind: "heading", level: 2, text: "Opening" },
      slides,
      orbit,
      talk,
      { blockId: "closing", schemaVersion: 1, kind: "heading", level: 2, text: "Closing" },
      extra,
      aside,
    ]);
    const created = await create({
      ...body,
      document: { ...body.document, images: [still], document: { contents: true } },
    });
    const html = await (await fetch(created.url)).text();
    // Before Run the slide is its still, and nothing on the page runs.
    expect(html).toContain(
      `<img class="deck-slide__still" src="/s/${created.shareId}/images/${still.sha256}" alt="Orbit — Scene">`,
    );
    expect(html).not.toContain('sandbox="allow-scripts"');
    expect(html).toContain(
      `<a class="run-link" href="/s/${created.shareId}?run=orbit&amp;slide=s2#review--s2">Run slide</a>`,
    );
    expect(html).toContain("Run it only if you trust the person who shared this link.");

    // Run opens that one slide in a frame of its own, sandboxed to scripts.
    const ran = await (await fetch(`${created.url}?run=orbit&slide=s2`)).text();
    const frames = ran.match(/<iframe[^>]*sandbox="allow-scripts"[^>]*>/g) ?? [];
    expect(frames).toHaveLength(1);
    expect(frames[0]).toContain('class="deck-slide__picture"');
    expect(frames[0]).toContain('title="Orbit — Scene, running"');
    expect(frames[0]).not.toContain("allow-same-origin");
    expect(ran).toContain(`<a class="run-link" href="/s/${created.shareId}#review--s2">Stop</a>`);
    // Every way out of the running slide loads the page without the run, so
    // its page stops rather than running on hidden; a link to it stays put.
    expect(ran).toContain(`<a rel="prev" href="/s/${created.shareId}#review--s1">Previous</a>`);
    expect(ran).toContain(`<a href="/s/${created.shareId}#review">All slides</a>`);
    expect(ran).toContain(`<li><a href="/s/${created.shareId}#review--s1">Intro</a></li>`);
    expect(ran).toContain('<li><a href="#review--s2">Scene</a></li>');
    expect(ran).toContain('<a rel="next" href="#review--s2">Next</a>');
    expect(ran).not.toMatch(/href="#review(--s1)?"/);
    // So does every other link within the page: its contents, and another deck.
    expect(ran).toContain(`<a href="/s/${created.shareId}#opening">Opening</a>`);
    expect(ran).toContain(`<a href="/s/${created.shareId}#closing">Closing</a>`);
    expect(ran).toContain(`<li><a href="/s/${created.shareId}#aside--s9">Two</a></li>`);
    expect(ran).not.toMatch(/href="#(opening|closing|aside[^"]*)"/);
    // Before Run the links stay on the page.
    expect(html).toContain('<a rel="prev" href="#review--s1">Previous</a>');
    expect(html).toContain('<li><a href="#review--s1">Intro</a></li>');
    expect(html).toContain('<a href="#opening">Opening</a>');
    expect(html).toContain('<li><a href="#aside--s9">Two</a></li>');
    const src = (/src="([^"]+)"/.exec(frames[0] ?? "")?.[1] ?? "").replace(/&amp;/g, "&");
    const page = await fetch(src);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain("sandbox allow-scripts;");
    expect(page.headers.get("content-security-policy")).toContain("connect-src 'none'");
    expect(await page.text()).toContain('<p id="count">0</p>');

    // A slide that does not show the prototype, or a prototype on no slide, runs nothing.
    const wrongSlide = await (await fetch(`${created.url}?run=orbit&slide=s1`)).text();
    expect(wrongSlide).not.toContain('sandbox="allow-scripts"');
    const unknown = await (await fetch(`${created.url}?run=slides&slide=s1`)).text();
    expect(unknown).not.toContain('sandbox="allow-scripts"');
  });

  test("runs a document design's slide from the frame it names alone", async () => {
    start();
    const report = {
      blockId: "report",
      schemaVersion: 52,
      kind: "design",
      title: "Report",
      size: "document",
      runsScript: true,
      frames: [
        { frameId: "summary", title: "Summary", html: "<h1>Summary</h1>" },
        {
          frameId: "detail",
          title: "Detail",
          html: '<p id="detail">Detail</p><script>document.body.dataset.ready = "yes";</script>',
        },
      ],
    };
    const created = await create(
      createBody([
        slides,
        report,
        {
          ...deck,
          slides: [
            { slideId: "s1", blockId: "slides", frameId: "intro" },
            { slideId: "s2", blockId: "report", frameId: "detail" },
          ],
        },
      ]),
    );
    const ran = await (await fetch(`${created.url}?run=report&slide=s2`)).text();
    const frame = /<iframe[^>]*sandbox="allow-scripts"[^>]*>/.exec(ran)?.[0] ?? "";
    const src = (/src="([^"]+)"/.exec(frame)?.[1] ?? "").replace(/&amp;/g, "&");
    const page = await (await fetch(src)).text();
    // The slide clips to its viewport, so the page draws the named frame
    // alone rather than the document's first frame above it.
    expect(page).toContain('<div class="octant-frame" id="detail" data-start>');
    expect(page).toContain(".octant-frame:not([data-start]) { display: none; }");
  });

  test("names a running slide that has no still by its title, and keeps a slide that reads tables from running", async () => {
    start();
    const sales = {
      blockId: "sales",
      schemaVersion: 47,
      kind: "table",
      columns: [{ id: "month", label: "Month", type: "text" }],
      rows: [["May"]],
    };
    const orbit = {
      blockId: "orbit",
      schemaVersion: 52,
      kind: "design",
      title: "Orbit",
      size: "slide",
      runsScript: true,
      data: [{ name: "sales", blockId: "sales" }],
      frames: [{ frameId: "scene", title: "Scene", html: "<canvas></canvas>" }],
    };
    const created = await create(
      createBody([
        sales,
        orbit,
        metric("arr", 12_000_000),
        {
          ...deck,
          slides: [
            { slideId: "s1", blockId: "orbit", frameId: "scene" },
            {
              slideId: "s2",
              blockId: "arr",
              title: "Revenue doubled",
              takeaway: "Twelve million a year.",
              layout: "big-number",
            },
          ],
        },
      ]),
    );
    const html = await (await fetch(created.url)).text();
    expect(html).toContain('<h3 class="deck-slide__title">Orbit — Scene</h3>');
    expect(html).toContain("This slide reads this artifact's own tables and sheets");
    expect(html).not.toContain("Run slide");
    const asked = await (await fetch(`${created.url}?run=orbit&slide=s1`)).text();
    expect(asked).not.toContain("<iframe");
  });

  test("frames an image at its focus and aspect from the viewer's own stylesheet", async () => {
    start();
    const pixel = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
      "base64",
    );
    const sha256 = createHash("sha256").update(pixel).digest("hex");
    const image = {
      imageRef: "image-1",
      mediaType: "image/png",
      byteLength: pixel.byteLength,
      sha256,
      data: pixel.toString("base64"),
    };
    const body = createBody([
      {
        blockId: "hero",
        schemaVersion: 37,
        kind: "image",
        alt: "A team at a whiteboard",
        imageRef: "image-1",
        focus: { x: 32, y: 61 },
        aspect: "16:9",
      },
    ]);
    const created = await create({ ...body, document: { ...body.document, images: [image] } });
    const html = await (await fetch(created.url)).text();
    expect(html).toMatch(
      /<img src="[^"]+" alt="A team at a whiteboard" class="focus-x-30 focus-y-60 aspect-16-9">/,
    );
    const css = await (await fetch(`${service?.publicUrl}/static/viewer.css`)).text();
    expect(css).toContain(".focus-x-30 { --focus-x: 30%; }");
    expect(css).toContain(".image img.aspect-16-9 { aspect-ratio: 16 / 9; }");
  });
});

describe("shared flows", () => {
  test("admits a flow the host wrote at the share's newest block version, without its transitions' motion", async () => {
    start();
    const screen = (blockId: string, title: string) =>
      decodeCanvasBlock({
        schemaVersion: CANVAS_SCHEMA_VERSION,
        blockId,
        kind: "mockup",
        device: "phone",
        title,
        nodes: [{ nodeId: "next", component: "button", label: "Next" }],
      });
    const flow = decodeCanvasBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "signup",
      kind: "flow",
      title: "Sign up",
      screens: [
        { screenId: "welcome", blockId: "welcome-screen" },
        { screenId: "done", blockId: "done-screen" },
      ],
      edges: [
        {
          edgeId: "go",
          fromScreenId: "welcome",
          toScreenId: "done",
          fromNodeId: "next",
          label: "Next",
          transition: "push",
        },
      ],
    });
    // The host writes the link as it does for a person publishing one.
    const document = buildCanvasPublicShareDocument({
      definition: {
        title: "Sign-up flow",
        blocks: [screen("welcome-screen", "Welcome"), screen("done-screen", "Done"), flow],
      },
      publishedAt: "2026-10-21T00:00:00.000Z",
      markupAcknowledged: false,
    });
    const shared = document.blocks.find((block) => block.blockId === "signup");
    // A Canvas newer than the share names its blocks at the share's newest
    // block version, which is past the flow transition's own version; the
    // motion still stays behind, so the service never reads it.
    expect(shared).toMatchObject({
      schemaVersion: CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION,
      edges: [{ edgeId: "go", fromScreenId: "welcome", toScreenId: "done", label: "Next" }],
    });
    expect(JSON.stringify(document)).not.toContain('"transition"');
    expect(JSON.stringify(document)).not.toContain("push");
    const created = await create({
      schemaVersion: 1,
      kind: "canvas-public-share-create",
      document,
      expiry: { kind: "days", days: 30 },
    });
    const html = await (await fetch(created.url)).text();
    expect(html).toContain("Sign up");
    expect(html).toContain("Welcome");
    expect(html).toContain("Done");
  });
});
