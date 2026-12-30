// Hosts in one process, each the real remote gateway behind a real TLS listener
// serving a certificate it made itself. A window on one computer asks a linked
// one to sign in to a provider account. A computer whose person allowed it holds
// the request as a question; nothing starts until a person there accepts, and
// then the provider's own sign-in runs there, outside Octant. The computer that
// asked is told one word. Each computer's view of the provider's own app is a
// fake a test sets, as the person would by signing in in a terminal.

import { randomUUID } from "node:crypto";
import { Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import {
  HubMemberId,
  HubSignInRequestId,
  decodeHubSignInAsk,
  decodeEventActor,
  type HubSignInKind,
} from "@octant/contracts";
import {
  allowComputer,
  HubTestNetwork,
  startHubTestHost,
  type HubTestHost,
} from "./hubHost.test-support";
import { HUB_LINK_HEADER, HUB_PEER_KEY_HEADER, signHubLinkRequest } from "./hubLink";
import { directSignInPath } from "./directSignIn";
import type { RemoteRouteFacts } from "../remoteRoutePolicy";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const window = { kind: "local-window" } as const;
const decodeMemberId = Schema.decodeUnknownSync(HubMemberId);
const decodeRequestId = Schema.decodeUnknownSync(HubSignInRequestId);
const MINUTE = 60_000;
const CLAUDE: HubSignInKind = "claude-subscription";
const CODEX: HubSignInKind = "codex-subscription";

function makeClock() {
  const state = { offset: 0 };
  return { state, now: () => Date.now() + state.offset };
}
type Clock = ReturnType<typeof makeClock>;

function start(network: HubTestNetwork, clock: Clock, name: string, last: number) {
  return startHubTestHost({
    name,
    address: `100.101.102.${last}`,
    network,
    cleanups,
    wakeClock: clock.now,
    now: clock.now,
  });
}

/** Two linked computers; the laptop's person lets the other ask it to sign in, unless a test says not. */
async function startPair(receiveSignIn = true) {
  const network = new HubTestNetwork();
  const clock = makeClock();
  const asker = await start(network, clock, "Mac mini", 103);
  const laptop = await start(network, clock, "Laptop", 104);
  await allowComputer(asker, laptop, { requestSignIn: true });
  await allowComputer(
    laptop,
    asker,
    receiveSignIn ? { receiveSignIn: true } : { incoming: "view" },
  );
  return { network, clock, asker, laptop };
}

const ask = (asker: HubTestHost, laptop: HubTestHost, kind: HubSignInKind = CLAUDE) =>
  asker.signIn.ask(decodeHubSignInAsk({ memberId: laptop.hostId, kind }), window);

async function askedId(asker: HubTestHost, laptop: HubTestHost, kind: HubSignInKind = CLAUDE) {
  const asked = await ask(asker, laptop, kind);
  if (asked.status !== "asked") throw new Error(JSON.stringify(asked));
  return asked.requestId;
}

const held = (host: HubTestHost) => host.spokeSignIn.view().requests;
const changes = (host: HubTestHost, change: string) =>
  host.records.filter((record) => record.change === change);
const heardBy = (asker: HubTestHost) => asker.signIn.status().map((entry) => entry.result);

/** A request to `recipient`'s listener signed with `signer`'s identity key, as the signer's own server would. */
function signedRequest(input: {
  readonly signer: HubTestHost;
  readonly recipient: HubTestHost;
  readonly clock: Clock;
  readonly path: string;
  readonly body: unknown;
}) {
  const body = JSON.stringify(input.body);
  return input.recipient.hubLink(
    new Request(`${input.recipient.origin}${input.path}`, {
      method: "POST",
      headers: {
        host: `${input.recipient.address}:8443`,
        "content-type": "application/json",
        [HUB_PEER_KEY_HEADER]: input.signer.hostPublicKey,
        [HUB_LINK_HEADER]: signHubLinkRequest({
          signHostPayload: input.signer.signHostPayload,
          senderMemberId: input.signer.hostId,
          recipientMemberId: input.recipient.hostId,
          method: "POST",
          path: input.path,
          body,
          now: input.clock.now(),
        }),
      },
      body,
    }),
    { sourceClass: "tailscale" } as RemoteRouteFacts,
  );
}

describe("a sign-in request from another computer's window", () => {
  it("waits for a person on the computer it was asked of, and starts nothing before they accept", async () => {
    const { asker, laptop } = await startPair();
    laptop.accounts[CLAUDE] = "signed-out";

    const requestId = await askedId(asker, laptop);

    expect(held(laptop).map((request) => [request.requestId, request.kind, request.state])).toEqual(
      [[requestId, CLAUDE, "asked"]],
    );
    // No command is shown, no account is checked for, and the asker still hears only that it asked.
    expect(held(laptop)[0]?.guidance).toBeUndefined();
    const early = await laptop.spokeSignIn.check(requestId, window);
    expect(early).toEqual({ status: "refused", kind: "not-accepted-yet" });
    expect(changes(laptop, "sign-in-accepted")).toEqual([]);
    expect(heardBy(asker)).toEqual(["asked"]);
  });

  it("shows the provider's own command only once a person accepts, and tells the asker signed-in after", async () => {
    const { asker, laptop } = await startPair();
    const requestId = await askedId(asker, laptop);

    const accepted = laptop.spokeSignIn.accept(requestId, window);
    expect(accepted.status).toBe("accepted");
    expect(held(laptop)[0]?.state).toBe("accepted");
    expect(held(laptop)[0]?.guidance).toContain("claude auth login");
    // Still waiting on the person's terminal.
    expect(await laptop.spokeSignIn.check(requestId, window)).toEqual({ status: "pending" });
    expect(heardBy(asker)).toEqual(["asked"]);

    laptop.accounts[CLAUDE] = "signed-in";
    expect(await laptop.spokeSignIn.check(requestId, window)).toEqual({
      status: "ended",
      outcome: "signed-in",
    });

    expect(held(laptop)).toEqual([]);
    expect(heardBy(asker)).toEqual(["signed-in"]);
    expect(
      changes(laptop, "sign-in-accepted").map((record) => record.actingPrincipal.kind),
    ).toEqual(["local-window"]);
  });

  it("shows the command for the account this host uses, not a bare one", async () => {
    const { asker, laptop } = await startPair();
    laptop.signInCommands[CLAUDE] = "CLAUDE_CONFIG_DIR='/a' '/opt/claude' auth login";
    const requestId = await askedId(asker, laptop);

    const accepted = laptop.spokeSignIn.accept(requestId, window);

    expect(accepted.status === "accepted" && accepted.guidance).toContain(
      "run CLAUDE_CONFIG_DIR='/a' '/opt/claude' auth login.",
    );
  });

  it("admits one of two requests for the same account that arrive together", async () => {
    const { asker, laptop } = await startPair();
    let release: () => void = () => {};
    laptop.accountGate.current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sender = decodeMemberId(asker.hostId);
    const peer = laptop.direct.setupPeer(asker.hostId);
    if (peer === undefined) throw new Error("Missing link.");
    const first = laptop.spokeSignIn.receive(
      sender,
      {
        requestId: decodeRequestId("22222222-2222-4222-8222-222222222222"),
        kind: CLAUDE,
      },
      peer,
    );
    const second = laptop.spokeSignIn.receive(
      sender,
      {
        requestId: decodeRequestId("33333333-3333-4333-8333-333333333333"),
        kind: CLAUDE,
      },
      peer,
    );
    release();

    const answers = await Promise.all([first, second]);

    expect(answers.map((answer) => answer.status).sort()).toEqual(["asked", "refused"]);
    expect(held(laptop)).toHaveLength(1);
  });

  it("tells the asker declined when the person declines", async () => {
    const { asker, laptop } = await startPair();
    const requestId = await askedId(asker, laptop, CODEX);

    expect(await laptop.spokeSignIn.decline(requestId, window)).toEqual({ status: "declined" });

    expect(held(laptop)).toEqual([]);
    expect(heardBy(asker)).toEqual(["declined"]);
    expect(changes(laptop, "sign-in-declined")).toHaveLength(1);
  });

  it("tells the asker failed when the provider's own app can no longer be read", async () => {
    const { asker, laptop } = await startPair();
    const requestId = await askedId(asker, laptop);
    laptop.spokeSignIn.accept(requestId, window);
    laptop.accounts[CLAUDE] = "unavailable";

    expect(await laptop.spokeSignIn.check(requestId, window)).toEqual({
      status: "ended",
      outcome: "failed",
    });

    expect(heardBy(asker)).toEqual(["failed"]);
  });

  it("lapses after ten minutes, even once accepted, and tells the asker expired", async () => {
    const { asker, laptop, clock } = await startPair();
    const requestId = await askedId(asker, laptop);
    laptop.spokeSignIn.accept(requestId, window);

    clock.state.offset += 10 * MINUTE + 1;
    await laptop.spokeSignIn.tick();

    expect(held(laptop)).toEqual([]);
    expect(heardBy(asker)).toEqual(["expired"]);
    expect(await laptop.spokeSignIn.accept(requestId, window)).toEqual({
      status: "refused",
      kind: "unknown-request",
    });
  });

  it("keeps an outcome word the asker could not take and sends it when the asker is back", async () => {
    const { network, asker, laptop } = await startPair();
    const requestId = await askedId(asker, laptop);
    network.stop(asker.address);

    expect(await laptop.spokeSignIn.decline(requestId, window)).toEqual({ status: "declined" });
    expect(heardBy(asker)).toEqual(["asked"]);

    network.start(asker.address);
    await laptop.spokeSignIn.tick();
    expect(heardBy(asker)).toEqual(["declined"]);
  });
});

describe("a computer that refuses a sign-in request", () => {
  it("refuses when its person did not allow it, and holds nothing", async () => {
    const { asker, laptop } = await startPair(false);

    const asked = await ask(asker, laptop);

    expect(asked).toEqual({ status: "refused", kind: "answer-refused" });
    expect(held(laptop)).toEqual([]);
    expect(heardBy(asker)).toEqual([{ refused: "answer-refused" }]);
    expect(laptop.records).toEqual([]);
  });

  it("drops what it holds, and says nothing more to the asker, when the person takes the permission back", async () => {
    const { asker, laptop } = await startPair();
    await askedId(asker, laptop);

    await allowComputer(laptop, asker, { incoming: "view" });
    await laptop.spokeSignIn.tick();

    expect(held(laptop)).toEqual([]);
    expect(heardBy(asker)).toEqual(["asked"]);
  });

  it("refuses a kind it does not know", async () => {
    const { clock, asker, laptop } = await startPair();

    const answered = await signedRequest({
      signer: asker,
      recipient: laptop,
      clock,
      path: directSignInPath,
      body: { requestId: "22222222-2222-4222-8222-222222222222", kind: "gemini-subscription" },
    });

    expect(answered?.status).toBe(403);
    expect(await answered?.json()).toEqual({ status: "refused", kind: "unknown-kind" });
    expect(held(laptop)).toEqual([]);
  });

  it("refuses a kind it has no provider for", async () => {
    const { asker, laptop } = await startPair();
    laptop.accounts[CODEX] = "unavailable";

    expect(await ask(asker, laptop, CODEX)).toEqual({ status: "refused", kind: "unknown-kind" });
  });

  it("refuses an account that is already signed in", async () => {
    const { asker, laptop } = await startPair();
    laptop.accounts[CLAUDE] = "signed-in";

    expect(await ask(asker, laptop)).toEqual({ status: "refused", kind: "already-signed-in" });
    expect(held(laptop)).toEqual([]);
  });

  it("refuses a second request for the same account while one is open", async () => {
    const { asker, laptop } = await startPair();
    await askedId(asker, laptop);

    expect(await ask(asker, laptop)).toEqual({ status: "refused", kind: "already-asked" });
    expect(held(laptop)).toHaveLength(1);
  });

  it("refuses the fourth request in an hour from the same requester, and allows one after the hour", async () => {
    const { clock, asker, laptop } = await startPair();
    for (let index = 0; index < 3; index += 1) {
      const requestId = await askedId(asker, laptop);
      await laptop.spokeSignIn.decline(requestId, window);
    }

    expect(await ask(asker, laptop)).toEqual({ status: "refused", kind: "rate-limited" });
    expect(held(laptop)).toEqual([]);

    clock.state.offset += 61 * MINUTE;
    expect((await ask(asker, laptop)).status).toBe("asked");
  });

  it("refuses a request body that could carry a code or an address", async () => {
    const { clock, asker, laptop } = await startPair();

    const answered = await signedRequest({
      signer: asker,
      recipient: laptop,
      clock,
      path: directSignInPath,
      body: {
        requestId: "22222222-2222-4222-8222-222222222222",
        kind: CLAUDE,
        url: "https://example.test/device?code=ABCD-EFGH",
      },
    });

    expect(answered?.status).toBe(400);
    expect(held(laptop)).toEqual([]);
  });
});

describe("who can send or settle a sign-in request", () => {
  it("accepts a request only from a computer its person allowed to ask", async () => {
    const { network, clock, laptop } = await startPair();
    const other = await start(network, clock, "Desktop", 106);
    await allowComputer(laptop, other, { requestSignIn: true });

    const fromPeer = await signedRequest({
      signer: other,
      recipient: laptop,
      clock,
      path: directSignInPath,
      body: { requestId: "22222222-2222-4222-8222-222222222222", kind: CLAUDE },
    });

    expect(fromPeer?.status).toBe(403);
    expect(held(laptop)).toEqual([]);
  });

  it("lets a computer end only a request that was asked of it", async () => {
    const { network, clock, asker, laptop } = await startPair();
    const other = await start(network, clock, "Desktop", 106);
    await allowComputer(other, asker, { receiveSignIn: true });
    const requestId = await askedId(asker, laptop);

    const forged = await signedRequest({
      signer: other,
      recipient: asker,
      clock,
      path: directSignInPath,
      body: { requestId, outcome: "signed-in" },
    });

    expect(forged?.status).toBe(403);
    expect(heardBy(asker)).toEqual(["asked"]);
  });

  it("refuses an outcome word the asker never asked for, and one that is not a word", async () => {
    const { clock, asker, laptop } = await startPair();

    const unknown = await signedRequest({
      signer: laptop,
      recipient: asker,
      clock,
      path: directSignInPath,
      body: { requestId: "22222222-2222-4222-8222-222222222222", outcome: "signed-in" },
    });
    const notAWord = await signedRequest({
      signer: laptop,
      recipient: asker,
      clock,
      path: directSignInPath,
      body: {
        requestId: "22222222-2222-4222-8222-222222222222",
        outcome: "ok:person@example.test",
      },
    });

    expect(unknown?.status).toBe(403);
    expect(notAWord?.status).toBe(400);
  });

  it("is sent only to a linked computer, where this one's person allowed it", async () => {
    const { asker, laptop } = await startPair();

    expect(await ask(laptop, asker)).toEqual({ status: "refused", kind: "sign-in-not-granted" });
    const stranger = decodeHubSignInAsk({
      memberId: "99999999-9999-4999-8999-999999999999",
      kind: CLAUDE,
    });
    expect(await asker.signIn.ask(stranger, window)).toEqual({
      status: "refused",
      kind: "unknown-member",
    });
  });
});

describe("what the computer that asked and the journal learn", () => {
  it("keeps only the request, the kind, and one outcome word, and never the command", async () => {
    const { asker, laptop } = await startPair();
    const requestId = await askedId(asker, laptop);
    const accepted = laptop.spokeSignIn.accept(requestId, window);
    laptop.accounts[CLAUDE] = "signed-in";
    await laptop.spokeSignIn.check(requestId, window);

    const guidance = accepted.status === "accepted" ? accepted.guidance : "";
    expect(guidance).not.toBe("");
    const entry = asker.signIn.status()[0];
    expect(Object.keys(entry ?? {}).sort()).toEqual([
      "askedAt",
      "kind",
      "memberId",
      "requestId",
      "result",
    ]);
    expect(entry?.result).toBe("signed-in");

    // The asker's saved state and every journal entry on both computers carry no command, code, address, or name.
    const everything = JSON.stringify([
      asker.signIn.status(),
      asker.state.load(),
      asker.records,
      laptop.records,
      asker.requests,
    ]);
    expect(everything).not.toContain(guidance);
    expect(everything).not.toContain("auth login");
    expect(everything).not.toMatch(/@|https?:\/\/(?!100\.)|code=|token/i);
  });

  it("journals the request, the decision, and the outcome where it was asked, with the outcome word", async () => {
    const { asker, laptop } = await startPair();
    const requestId = await askedId(asker, laptop);
    laptop.spokeSignIn.accept(requestId, window);
    laptop.accounts[CLAUDE] = "signed-in";
    await laptop.spokeSignIn.check(requestId, window);

    expect(
      laptop.records
        .filter((record) => record.change.startsWith("sign-in-"))
        .map((record) => [record.change, record.signInKind, record.signInOutcome]),
    ).toEqual([
      ["sign-in-requested", CLAUDE, undefined],
      ["sign-in-accepted", CLAUDE, undefined],
      ["sign-in-ended", CLAUDE, "signed-in"],
    ]);
    expect(changes(asker, "sign-in-outcome-received")[0]?.signInOutcome).toBe("signed-in");
  });
});

it("asks one independent computer with both sign-in grants and stops reporting after revocation", async () => {
  const network = new HubTestNetwork();
  const clock = makeClock();
  const laptop = await start(network, clock, "Laptop", 110);
  const box = await start(network, clock, "Devbox", 111);
  const actor = decodeEventActor({ kind: "local-user", actorId: randomUUID() });
  const link = async (
    host: HubTestHost,
    other: HubTestHost,
    grant: "requestSignIn" | "receiveSignIn",
  ) => {
    const peer = other.direct.endpoint();
    if (!peer) throw Error("Missing listener");
    expect(
      await host.direct.change(
        {
          kind: "approve",
          peer,
          expectedVersion: 0,
          access: {
            incoming: "off",
            outgoing: false,
            sendMoves: false,
            receiveMoves: false,
            projects: [],
            [grant]: true,
          },
        },
        actor,
        () => true,
      ),
    ).toMatchObject({ status: "saved" });
  };
  await link(laptop, box, "requestSignIn");
  expect(await ask(laptop, box)).toMatchObject({ status: "refused" });
  expect(held(box)).toEqual([]);
  await link(box, laptop, "receiveSignIn");
  expect(await ask(box, laptop)).toMatchObject({ status: "refused" });
  expect(laptop.direct.senders.listFullMembers()).toEqual([]);
  const id = await askedId(laptop, box);
  expect(held(box)).toMatchObject([{ requestId: id, from: "Laptop", state: "asked" }]);
  expect(await box.spokeSignIn.check(id, window)).toMatchObject({ status: "refused" });
  expect(box.spokeSignIn.accept(id, window)).toMatchObject({ status: "accepted" });
  box.accounts[CLAUDE] = "signed-in";
  expect(await box.spokeSignIn.check(id, window)).toMatchObject({
    status: "ended",
    outcome: "signed-in",
  });
  expect(heardBy(laptop)).toEqual(["signed-in"]);
  const second = await askedId(laptop, box, CODEX);
  expect(box.spokeSignIn.accept(second, window)).toMatchObject({ status: "accepted" });
  let release = () => {};
  box.accountGate.current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const checking = box.spokeSignIn.check(second, window);
  expect(
    await box.direct.change(
      { kind: "revoke", id: decodeMemberId(laptop.hostId), expectedVersion: 1 },
      actor,
      () => true,
    ),
  ).toMatchObject({ status: "saved" });
  box.accounts[CODEX] = "signed-in";
  release();
  expect(await checking).toMatchObject({ status: "refused" });
  expect(held(box)).toEqual([]);
  await box.spokeSignIn.tick();
  expect(laptop.signIn.status().find((entry) => entry.requestId === second)?.result).toBe("asked");
});
