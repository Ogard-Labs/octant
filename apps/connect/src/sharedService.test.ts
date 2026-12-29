import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  CONNECT_SHARED_ROUTES,
  decodeConnectInvitationFound,
  decodeConnectSharedBookPart,
  decodeConnectSharedOutcome,
  decodeConnectSharedPeople,
  decodeConnectShares,
} from "@octant/contracts/connect-shared-store";
import { sha256Hex } from "./keys.ts";
import {
  lockedNote,
  namedFile,
  randomName,
  type Saying,
  says,
  sealFor,
  sharedFile,
  TestCard,
  TestShare,
} from "./shared.test-support.ts";
import { type Sent, type SignedInComputer, TestService } from "./signedService.test-support.ts";

setDefaultTimeout(30_000);

const ANNA = "anna@example.com";
const BEN = "ben@example.org";
const DONE = { status: "done" } as const;
const ROUTES = CONNECT_SHARED_ROUTES;
let service: TestService | undefined;

afterEach(() => {
  service?.remove();
  service = undefined;
});

const its = (): TestService => {
  if (service === undefined) throw new Error("Not started.");
  return service;
};

/** Anna and Ben, on one computer each, where sharing is on. */
async function start(accountMegabits = 0) {
  service = new TestService(ANNA, accountMegabits);
  service.admin("add", BEN);
  service.admin("sharing", "on");
  return { anna: await somebody(ANNA), ben: await somebody(BEN) };
}

interface Somebody extends SignedInComputer {
  readonly card: TestCard;
}
async function somebody(email: string): Promise<Somebody> {
  const signedIn = await its().computer(email);
  const card = new TestCard();
  const { entry, identity } = signedIn.standing;
  expect(await its().askJson("PUT", ROUTES.card, signedIn.key, card.statement(entry, identity)));
  return { ...signedIn, card };
}

const state = async ({ key }: Somebody) =>
  decodeConnectShares(await its().askJson("GET", ROUTES.shares, key));
const outcome = async (method: string, path: string, { key }: Somebody, value?: unknown) =>
  decodeConnectSharedOutcome(await its().askJson(method, path, key, value));
const filePath = (share: TestShare, digest: string) =>
  `${ROUTES.file}?share=${share.share}&file=${digest}`;

async function sends(who: Somebody, share: TestShare, body: Uint8Array) {
  const response = await its().ask("PUT", filePath(share, sha256Hex(body)), who.key, { body });
  return decodeConnectSharedOutcome(await response.json());
}
async function writes(who: Somebody, share: TestShare, ...sayings: ReadonlyArray<Saying>) {
  const { book, request } = share.run(who.card, Date.now(), ...sayings);
  const said = await outcome("POST", ROUTES.book, who, request);
  if (said.status === "done") share.book = book;
  return said;
}

/** One that Anna shares with Ben, who may edit it. */
async function shared(anna: Somebody, ben: Somebody) {
  const share = new TestShare();
  const text = sharedFile(3 * 1024 * 1024);
  expect(await writes(anna, share, says.open([anna.card]))).toEqual(DONE);
  expect(await sends(anna, share, text)).toEqual(DONE);
  expect(await writes(anna, share, says.version(text))).toEqual(DONE);
  const [invitation, answer] = [randomName(), lockedNote()];
  const until = new Date(Date.now() + 60_000).toISOString();
  const invites = { invitation, share: share.share, until, offer: lockedNote(), seals: [] };
  expect(await outcome("PUT", ROUTES.invitation, anna, invites)).toEqual(DONE);
  const found = await its().askJson("GET", `${ROUTES.invitation}?name=${invitation}`, ben.key);
  expect(decodeConnectInvitationFound(found)).toMatchObject({
    status: "ok",
    address: ANNA,
    offer: invites.offer,
  });
  expect(await outcome("POST", ROUTES.answer, ben, { invitation, answer })).toEqual(DONE);
  expect((await state(anna)).invitations[0]?.answers).toMatchObject([{ answer, address: BEN }]);
  expect(await writes(anna, share, says.give(1, "edit", [ben.card], answer))).toEqual(DONE);
  return { share, text };
}

describe("shares over the wire", () => {
  test("are begun, given, read, written in, sealed once more and ended", async () => {
    const { anna, ben } = await start();
    const { share, text } = await shared(anna, ben);
    expect((await state(ben)).shares).toEqual([
      { share: share.share, person: 1, place: 3, last: share.book?.last },
    ] as never);
    const read = async (after: number) =>
      decodeConnectSharedBookPart(
        await its().askJson(
          "GET",
          `${ROUTES.book}?share=${share.share}&after=${String(after)}`,
          ben.key,
        ),
      );
    const part = await read(1);
    if (part.status !== "ok") throw new Error(part.status);
    expect([part.entries.length, part.place, part.seals.length]).toEqual([2, 3, 1]);
    const file = await its().ask("GET", filePath(share, sha256Hex(text)), ben.key);
    expect(sha256Hex(new Uint8Array(await file.arrayBuffer()))).toBe(sha256Hex(text));
    const people = await its().askJson("GET", `${ROUTES.people}?share=${share.share}`, ben.key);
    expect(decodeConnectSharedPeople(people)).toMatchObject({
      people: [{ person: 0, address: ANNA }],
    });

    const his = sharedFile();
    expect(await sends(ben, share, his)).toEqual(DONE);
    expect(await writes(ben, share, says.version(his))).toEqual(DONE);
    const asks = { share: share.share, key: 1 };
    expect(await outcome("POST", ROUTES.seal, ben, asks)).toEqual(DONE);
    const seal = { share: share.share, seal: sealFor(ben.card.name, 1) };
    expect(await outcome("PUT", ROUTES.seal, anna, seal)).toEqual(DONE);

    expect(await outcome("POST", ROUTES.stop, ben, { share: share.share })).toEqual(DONE);
    expect((await state(anna)).shares).toMatchObject([{ leaves: [1] }]);
    expect(await writes(anna, share, says.end(1), says.close)).toEqual(DONE);
    expect(await read(4)).toMatchObject({ place: 5, seals: [] });
    expect((await state(anna)).space.bytes).toBeLessThan(10_000);
  });

  test("tell a computer that knows about them that there is something new", async () => {
    const { anna, ben } = await start();
    const { share } = await shared(anna, ben);
    // What was new before is told by then.
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    const [knows, older] = [
      await its().contact(ben.key, { shares: true }),
      await its().contact(anna.key, { library: true }),
    ];
    expect(await writes(anna, share, says.right(1, "view"))).toEqual(DONE);
    expect(await writes(anna, share, says.right(1, "edit"))).toEqual(DONE);
    await knows.isTold("shares");
    expect(knows.heard.filter((kind) => kind === "shares")).toHaveLength(1);
    // Such a word would end the contact of an app from before it.
    expect(older.heard.filter((kind) => kind === "shares")).toHaveLength(0);
  });

  test("answer nobody who is not in, and take no request in another form", async () => {
    const { anna, ben } = await start();
    const { share, text } = await shared(anna, ben);
    const digest = sha256Hex(text);
    const waits = await its().signIn(BEN);
    const asks: ReadonlyArray<readonly [string, string, Sent?]> = [
      ["GET", ROUTES.shares],
      ["GET", `${ROUTES.book}?share=${share.share}&after=0`],
      ["GET", `${ROUTES.people}?share=${share.share}`],
      ["GET", filePath(share, digest)],
      ["PUT", filePath(share, digest), { body: text }],
      ["PUT", ROUTES.card, { body: "{}" }],
      ["POST", ROUTES.book, { body: "{}" }],
      ["POST", ROUTES.seal, { body: "{}" }],
      ["PUT", ROUTES.seal, { body: "{}" }],
      ["GET", `${ROUTES.invitation}?name=${randomName()}`],
      ["PUT", ROUTES.invitation, { body: "{}" }],
      ["DELETE", `${ROUTES.invitation}?name=${randomName()}`],
      ["POST", ROUTES.answer, { body: "{}" }],
      ["DELETE", `${ROUTES.answer}?name=${randomName()}&answer=${digest}`],
      ["POST", ROUTES.stop, { body: "{}" }],
    ];
    for (const [method, path, sent] of asks) {
      const refused = async (key: Somebody["key"]) =>
        ((await (await its().ask(method, path, key, sent)).json()) as { kind?: string }).kind;
      expect([path, await refused(waits)]).toEqual([path, "not-allowed"]);
      const unsigned = await fetch(`${its().address}${path}`, {
        method,
        ...(sent?.body === undefined ? {} : { body: sent.body as string }),
      });
      expect(unsigned.status).toBeGreaterThanOrEqual(400);
    }
    const large = { body: "x".repeat(300 * 1024) };
    for (const [method, path, sent] of [
      ["GET", `${ROUTES.shares}?all=1`],
      ["GET", `${ROUTES.book}?after=0&share=${share.share}`],
      ["GET", `${ROUTES.book}?share=${share.share}&after=-1`],
      ["GET", `${ROUTES.book}?share=${share.share}&after=01`],
      ["GET", `${ROUTES.people}?share=${share.share.toUpperCase()}`],
      ["GET", filePath(share, "none")],
      ["GET", `${ROUTES.invitation}?name=1`],
      ["DELETE", `${ROUTES.answer}?name=${randomName()}&answer=1`],
      ["PUT", ROUTES.card, { body: "{}" }],
      ["PUT", ROUTES.card, large],
      ["POST", ROUTES.book, { body: `{"share":"${share.share}","entries":[],"seals":[]}` }],
      ["POST", ROUTES.stop, { body: `{"share":"${share.share}","more":1}` }],
      ["PUT", filePath(share, digest), { body: sharedFile(7 * 1024 * 1024 + 8) }],
    ] as ReadonlyArray<readonly [string, string, Sent?]>) {
      expect([path, (await its().ask(method, path, anna.key, sent)).status]).toEqual([path, 400]);
    }
    expect((await its().ask("PATCH", ROUTES.shares, anna.key, { body: "{}" })).status).toBe(404);
    expect((await its().ask("GET", "/v1/shares/more", anna.key)).status).toBe(404);
    // Another file than the one that was named, and one that is here already.
    const other = { body: sharedFile(), claims: text };
    const named = filePath(share, digest);
    expect(await (await its().ask("PUT", named, anna.key, other)).json()).toMatchObject({
      status: "not-taken",
      why: "broken",
    });
    expect(await sends(anna, share, text)).toEqual(DONE);
  });

  test("are stopped by whoever runs the service, while it runs", async () => {
    const { anna, ben } = await start();
    const { share, text } = await shared(anna, ben);
    expect(its().admin("stop-share", share.share).code).toBe(0);
    for (const who of [anna, ben]) {
      expect((await state(who)).shares).toMatchObject([{ share: share.share, stopped: true }]);
    }
    expect((await its().ask("GET", filePath(share, sha256Hex(text)), ben.key)).status).toBe(404);
    expect(await writes(anna, share, says.right(1, "view"))).toEqual({
      status: "not-taken",
      why: "over",
    });
    its().admin("sharing", "off");
    expect((await state(anna)).takes).toBe(false);
    const { request } = new TestShare().run(anna.card, Date.now(), says.open([anna.card]));
    expect(await outcome("POST", ROUTES.book, anna, request)).toEqual({
      status: "not-taken",
      why: "off",
    });
  });

  test("count toward the account's share of what the service carries", async () => {
    const { anna, ben } = await start(8);
    const share = new TestShare();
    expect(await writes(anna, share, says.open([anna.card]))).toEqual(DONE);
    const text = sharedFile(1024 * 1024);
    const began = performance.now();
    expect(await sends(anna, share, text)).toEqual(DONE);
    expect(await writes(anna, share, says.version(text))).toEqual(DONE);
    const got = await its().ask("GET", filePath(share, namedFile(text).digest), anna.key);
    await got.arrayBuffer();
    // One megabyte a second, with half a second of it at once.
    expect(performance.now() - began).toBeGreaterThan(700);
    // Ben's is his own.
    const his = performance.now();
    await state(ben);
    expect(performance.now() - his).toBeLessThan(500);
  });
});
