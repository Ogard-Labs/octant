// What a person is told and can do about themselves, from a computer of theirs
// to a real Octant Connect service. The service's own tests hold the rules.

import { CONNECT_ROUTES } from "@octant/contracts/octant-connect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  acceptComputer,
  acceptPhone,
  cleanUp,
  type Computer,
  computer,
  connected,
  EMPTY,
  ME,
  OTHER,
  reachable,
  run,
  service,
  shownBy,
  signIn,
  signInByMail,
  TEST_MS,
} from "./connectHost.test-support";
import { type ConnectServiceProcess, pairingKey, signPhoneIn } from "./connectService.test-support";

afterEach(cleanUp);

/** Asks Connect again each time it looks, rather than every ten minutes. */
const OFTEN = { timing: { retryMs: 50, profileLookMs: 0 } };
const PAGES = ["https://example.com/terms", "https://example.com/privacy"] as const;
const FIRST = { terms: PAGES[0], privacy: PAGES[1], from: "2027-02-01" };
const NEXT = { ...FIRST, from: "2027-06-01" };
const set = (at: ConnectServiceProcess, { from }: typeof FIRST) =>
  at.admin("terms", ...PAGES, from);
const DAY_MS = 24 * 60 * 60 * 1000;

/** A network on which some addresses answer as a service from before did. */
const olderAt = (paths: ReadonlyArray<string>) => async (url: string | URL, init?: RequestInit) =>
  paths.some((path) => String(url).endsWith(path))
    ? Response.json({ status: "refused", kind: "not-found" }, { status: 404 })
    : await fetch(url, init);

/** Two computers of one person, both on the list. */
async function two(at: ConnectServiceProcess) {
  const studio = computer(OFTEN);
  await signIn(studio, at);
  const laptop = computer(OFTEN, "Laptop");
  await signIn(laptop, at);
  await acceptComputer(studio, laptop);
  return { studio, laptop };
}

describe("the terms of a service", () => {
  it(
    "are named before anyone signs in, and signing in accepts them",
    async () => {
      const at = await service();
      const host = computer(OFTEN);
      expect(await host.connect.lookAt(at.address)).not.toHaveProperty("terms");
      set(at, FIRST);
      expect(await host.connect.lookAt(at.address)).toMatchObject({ status: "ok", terms: FIRST });
      const { signedIn } = await signIn(host, at);
      expect(signedIn?.terms).toEqual({ ...FIRST, acceptedAt: expect.any(String) });
      expect(signedIn).not.toHaveProperty("goesAt");
    },
    TEST_MS,
  );

  it(
    "wait for an answer once they are others, which is only for those the person saw",
    async () => {
      const at = await service();
      set(at, FIRST);
      const { studio, laptop } = await two(at);
      set(at, NEXT);
      await studio.connect.look();
      expect(studio.connect.status().signedIn?.terms).toEqual(NEXT);

      const early = await studio.connect.command({ kind: "accept-terms", from: FIRST.from });
      expect(early).toMatchObject({ status: "refused", kind: "terms-changed" });
      expect(early.connect.signedIn?.terms).toEqual(NEXT);
      const done = await run(studio, { kind: "accept-terms", from: NEXT.from });
      const accepted = { ...NEXT, acceptedAt: expect.any(String) };
      expect(done.signedIn?.terms).toEqual(accepted);
      // It is the account that accepted them, so nobody is asked on another computer.
      await laptop.connect.look();
      expect(laptop.connect.status().signedIn?.terms).toEqual(accepted);

      at.admin("terms", "none");
      const gone = await run(studio, { kind: "accept-terms", from: NEXT.from });
      expect(gone.signedIn).not.toHaveProperty("terms");
    },
    TEST_MS,
  );

  it(
    "are shown to a computer that waits, and can be accepted there",
    async () => {
      const at = await service();
      await signIn(computer(OFTEN), at);
      const laptop = computer(OFTEN, "Laptop");
      await signIn(laptop, at);
      await shownBy(laptop);
      set(at, FIRST);
      await laptop.connect.look();
      expect(laptop.connect.status()).toMatchObject({
        signedIn: { terms: FIRST },
        standing: { kind: "waiting" },
      });
      const done = await run(laptop, { kind: "accept-terms", from: FIRST.from });
      expect(done.signedIn?.terms?.acceptedAt).toBeDefined();
    },
    TEST_MS,
  );

  it(
    "stay as they were while Connect does not answer, and go with the sign-in",
    async () => {
      const at = await service();
      set(at, FIRST);
      let answers = true;
      const host = computer({
        ...OFTEN,
        fetch: async (url, init) => {
          if (!answers) throw new Error("The network went away.");
          return await fetch(url, init);
        },
      });
      await signIn(host, at);
      answers = false;
      await host.connect.look();
      expect(host.connect.status().signedIn?.terms).toMatchObject(FIRST);
      const refused = await host.connect.command({ kind: "accept-terms", from: FIRST.from });
      expect(refused).toMatchObject({ status: "refused", kind: "unreachable" });
      answers = true;
      await run(host, { kind: "sign-out" });
      at.admin("terms", "none");
      expect((await signIn(host, at, OTHER)).signedIn).not.toHaveProperty("terms");
    },
    TEST_MS,
  );
});

describe("a copy of what a service keeps", () => {
  it(
    "is a file to read, and nothing for a sign-in that waits",
    async () => {
      const at = await service({ mail: true });
      const studio = computer(OFTEN);
      await signIn(studio, at);
      const taken = await studio.connect.command({ kind: "take-copy" });
      if (taken.status !== "ok" || taken.copy === undefined) throw new Error("No copy.");
      expect(taken.copy.endsWith("}\n")).toBe(true);
      expect(taken.copy).toContain(`"${ME}"`);
      expect(taken.copy).not.toContain(OTHER);
      expect(taken).not.toHaveProperty("leaving");

      const laptop = computer(OFTEN, "Laptop");
      await signInByMail(laptop, at);
      const refused = await laptop.connect.command({ kind: "take-copy" });
      expect(refused).toMatchObject({ status: "refused", kind: "not-allowed" });
    },
    TEST_MS,
  );
});

describe("deleting the account", () => {
  const may = async (host: Computer) => {
    const answer = await host.connect.command({ kind: "look-at-leaving" });
    return answer.status === "ok" ? answer.leaving : answer.kind;
  };

  it(
    "ends the sign-in here and the list everywhere, on a computer that was away too",
    async () => {
      const { at, host, phone } = await reachable();
      await acceptPhone(host, phone);
      const laptop = computer(OFTEN, "Laptop");
      await signIn(laptop, at);
      await acceptComputer(host, laptop);
      await connected(laptop);
      await phone.follow();
      for (const { identity } of [host, laptop]) {
        const asked = { hostId: identity.hostId, devicePublicKey: pairingKey().spki } as never;
        expect(await phone.add(asked)).toMatchObject({ status: "added" });
      }
      const states = (of: Computer) => of.devices.map(({ state }) => state);
      expect(states(host)).toEqual(["active", "active"]);
      expect(states(laptop)).toEqual(["active"]);
      await laptop.connect.stop();

      expect(await may(host)).toBe("now");
      const done = await run(host, { kind: "delete-account", when: "now" });
      expect(done.signedIn).toBeUndefined();
      expect(host.held.state).toMatchObject({ unusedKeys: [] });
      expect(host.held.state).not.toHaveProperty("circle");
      expect(host.keys.size).toBe(0);
      // What accepting gave goes with it, and what was paired with a code stays.
      expect(states(host)).toEqual(["active", "revoked"]);
      expect(await phone.account()).toMatchObject({ status: "refused", kind: "not-signed-in" });
      expect(at.admin("people")).not.toContain(ME);

      const back = laptop.make(OFTEN);
      back.start();
      await vi.waitFor(() => {
        expect(back.status().signedIn?.contact).toBe("ended");
        expect(states(laptop)).toEqual(["revoked"]);
        expect(laptop.held.state.circle).toBeUndefined();
      }, 10_000);
    },
    TEST_MS,
  );

  it(
    "is asked once more when another computer changed the list in between",
    async () => {
      const at = await service();
      let meanwhile: (() => Promise<unknown>) | undefined;
      let asked = 0;
      const studio = computer({
        ...OFTEN,
        fetch: async (url, init) => {
          const path = new URL(String(url)).pathname;
          if (path === CONNECT_ROUTES.leave && init?.method === "POST") {
            asked += 1;
            const first = meanwhile;
            meanwhile = undefined;
            await first?.();
          }
          return await fetch(url, init);
        },
      });
      await signIn(studio, at);
      const laptop = computer(OFTEN, "Laptop");
      await signIn(laptop, at);
      await acceptComputer(studio, laptop);
      const phone = await signPhoneIn(at, ME);
      meanwhile = () => acceptPhone(laptop, phone);
      await run(studio, { kind: "delete-account", when: "now" });
      expect(asked).toBe(2);
      expect(at.admin("people")).not.toContain(ME);
    },
    TEST_MS,
  );

  it(
    "happens also where this computer cannot read its own list",
    async () => {
      const at = await service();
      const host = computer(OFTEN);
      await signIn(host, at);
      host.held.state = { ...host.held.state, circle: [] };
      const done = await run(host, { kind: "delete-account", when: "now" });
      expect(done.signedIn).toBeUndefined();
      expect(at.admin("people")).not.toContain(ME);
    },
    TEST_MS,
  );

  it(
    "changes nothing here when the service does not do it",
    async () => {
      const at = await service();
      let answers = true;
      const host = computer({
        ...OFTEN,
        fetch: async (url, init) => {
          if (!answers && init?.method === "POST") throw new Error("The network went away.");
          return await fetch(url, init);
        },
      });
      await signIn(host, at);
      answers = false;
      const refused = await host.connect.command({ kind: "delete-account", when: "now" });
      expect(refused).toMatchObject({ status: "refused", kind: "unreachable" });
      expect(refused.connect).toMatchObject({ signedIn: { email: ME }, standing: { kind: "in" } });
      expect(at.admin("people")).toContain(ME);
    },
    TEST_MS,
  );

  it(
    "waits seven days when it was not asked for on a computer that could do it at once",
    async () => {
      const at = await service();
      const { studio, laptop } = await two(at);
      const ordered = await run(studio, { kind: "delete-account", when: "later" });
      const goesAt = ordered.signedIn?.goesAt ?? "";
      expect(Date.parse(goesAt) - Date.now()).toBeGreaterThan(6 * DAY_MS);
      expect(ordered.standing).toEqual({ kind: "in" });
      await laptop.connect.look();
      expect(laptop.connect.status().signedIn?.goesAt).toBe(goesAt);

      const kept = await run(laptop, { kind: "keep-account" });
      expect(kept.signedIn).not.toHaveProperty("goesAt");
      // The other computer did not hear of it yet, and its person wants the same.
      expect(studio.connect.status().signedIn?.goesAt).toBe(goesAt);
      const again = await run(studio, { kind: "keep-account" });
      expect(again.signedIn).not.toHaveProperty("goesAt");
    },
    TEST_MS,
  );

  it(
    "says that the account stays only when the service does, on a computer that knew of no end",
    async () => {
      const at = await service();
      const { studio, laptop } = await two(at);
      await run(studio, { kind: "delete-account", when: "later" });
      let answers = false;
      await laptop.connect.stop();
      const back = laptop.make({
        ...OFTEN,
        fetch: async (url, init) => {
          if (!answers) throw new Error("The network went away.");
          return await fetch(url, init);
        },
      });
      expect(back.status().signedIn).not.toHaveProperty("goesAt");
      const away = await back.command({ kind: "keep-account" });
      expect(away).toMatchObject({ status: "refused", kind: "unreachable" });

      answers = true;
      expect(await back.command({ kind: "keep-account" })).toMatchObject({ status: "ok" });
      await studio.connect.look();
      expect(studio.connect.status().signedIn).not.toHaveProperty("goesAt");
    },
    TEST_MS,
  );

  it(
    "is for nobody who came in with a mailed code and waits",
    async () => {
      const at = await service({ mail: true });
      const studio = computer(OFTEN);
      await signIn(studio, at);
      await connected(studio);
      const laptop = computer(OFTEN, "Laptop");
      await signInByMail(laptop, at);
      expect(await may(laptop)).toBe("no");
      for (const when of ["now", "later"] as const) {
        const answer = await laptop.connect.command({ kind: "delete-account", when });
        expect(answer).toMatchObject({ status: "refused", kind: "not-allowed" });
        expect(answer.connect.signedIn?.email).toBe(ME);
      }
      expect(at.admin("people")).toContain(ME);
    },
    TEST_MS,
  );
});

describe("on a phone", () => {
  it(
    "the terms are read and accepted, and an account with no computer is deleted at once",
    async () => {
      const at = await service();
      set(at, FIRST);
      const phone = await signPhoneIn(at, ME);
      expect(await phone.terms(at.address)).toEqual(FIRST);
      const accepted = { terms: { ...FIRST, acceptedAt: expect.any(String) } };
      expect(await phone.notices()).toMatchObject({ status: "ok", value: accepted });
      set(at, NEXT);
      expect(await phone.acceptTerms(FIRST.from as never)).toBe("terms-changed");
      expect(await phone.notices()).toMatchObject({ value: { terms: NEXT } });
      expect(await phone.acceptTerms(NEXT.from as never)).toBeUndefined();
      expect(await phone.notices()).toMatchObject({
        value: { terms: { ...NEXT, acceptedAt: expect.any(String) } },
      });

      expect(await phone.leaving()).toEqual({ status: "ok", value: "now" });
      expect(await phone.deleteAccount("now")).toBeUndefined();
      expect(await phone.status()).toEqual({});
      expect(at.admin("people")).not.toContain(ME);
    },
    TEST_MS,
  );

  it(
    "an account with a computer goes in seven days, which the computer says and the phone stops",
    async () => {
      const at = await service();
      const studio = computer(OFTEN);
      await signIn(studio, at);
      const phone = await signPhoneIn(at, ME);
      await acceptPhone(studio, phone);
      expect(await phone.leaving()).toEqual({ status: "ok", value: "later" });
      expect(await phone.deleteAccount("now")).toBe("not-allowed");
      expect((await phone.status()).signedIn?.email).toBe(ME);
      expect(await phone.deleteAccount("later")).toBeUndefined();
      const told = await phone.notices();
      const goesAt = told.status === "ok" ? told.value.goesAt : undefined;
      expect(Date.parse(goesAt ?? "") - Date.now()).toBeGreaterThan(6 * DAY_MS);
      await studio.connect.look();
      expect(studio.connect.status().signedIn?.goesAt).toBe(goesAt);

      expect(await phone.keepAccount()).toBeUndefined();
      expect(await phone.keepAccount()).toBeUndefined();
      await studio.connect.look();
      expect(studio.connect.status().signedIn).not.toHaveProperty("goesAt");
      expect(at.admin("people")).toContain(ME);
    },
    TEST_MS,
  );
});

describe("a service from before there were terms", () => {
  it(
    "asks nobody for anything, and says what it cannot do yet",
    async () => {
      const at = await service();
      const { copy, leave, notices, terms } = CONNECT_ROUTES;
      const host = computer({ ...OFTEN, fetch: olderAt([copy, leave, notices, terms]) });
      const looked = await host.connect.lookAt(at.address);
      expect(looked).toMatchObject({ status: "ok" });
      expect(looked).not.toHaveProperty("terms");
      const { signedIn } = await signIn(host, at);
      expect(signedIn).not.toHaveProperty("terms");
      expect(signedIn).not.toHaveProperty("goesAt");
      for (const command of [
        { kind: "take-copy" },
        { kind: "look-at-leaving" },
        { kind: "delete-account", when: "now" },
        { kind: "delete-account", when: "later" },
      ] as const) {
        const answer = await host.connect.command(command);
        expect(answer).toMatchObject({ status: "refused", kind: "service-older" });
      }
      const { signedIn: still, standing } = host.connect.status();
      expect(still?.email).toBe(ME);
      expect(standing).toEqual({ kind: "in" });
      expect(host.held.profile).toEqual(EMPTY);
    },
    TEST_MS,
  );
});
