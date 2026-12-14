import { describe, expect, it } from "vitest";
import {
  StructuredOutputStore,
  createStructuredOutputHostPort,
  type OwnedOutputAdmission,
  type StructuredOutputOwner,
} from "./structuredOutputService";

const THREAD = "thread-1";
const SCHEMA = {
  type: "object",
  properties: { verdict: { enum: ["ship", "hold"] } },
  required: ["verdict"],
} as const;

function owner(
  key: string,
  options: {
    readonly turnId?: string;
    readonly admit?: (value: unknown) => OwnedOutputAdmission;
    readonly redact?: StructuredOutputOwner["redact"];
    readonly maxValueBytes?: number;
  } = {},
): StructuredOutputOwner & { readonly admitted: Array<unknown> } {
  const admitted: Array<unknown> = [];
  return {
    key,
    turnId: options.turnId ?? `turn-${key}`,
    redact: options.redact ?? ((value) => ({ status: "redacted", value, withheld: false })),
    maxValueBytes: options.maxValueBytes ?? 60 * 1024,
    admit: (value) => {
      const answer = options.admit?.(value) ?? "accepted";
      if (answer === "accepted") admitted.push(value);
      return answer;
    },
    admitted,
  };
}

async function submit(
  store: StructuredOutputStore,
  turnId: string,
  value: unknown,
): Promise<unknown> {
  const port = createStructuredOutputHostPort(THREAD, store, { turnId });
  if (port === undefined) return "no-tool";
  return port.submit(JSON.stringify(value));
}

describe("StructuredOutputStore holds", () => {
  it("another writer cannot replace or clear a held expectation", async () => {
    const store = new StructuredOutputStore();
    const claim = owner("a");
    expect(store.hold(THREAD, claim, SCHEMA)).toBe("held");

    store.expect(THREAD, { type: "string" });
    store.clear(THREAD);
    store.restore(THREAD, undefined);
    store.restore(THREAD, { schema: { type: "string" } });

    expect(store.isHeld(THREAD)).toBe(true);
    expect(store.hasExpectedSchema(THREAD)).toBe(false);
    expect(await submit(store, claim.turnId, { verdict: "ship" })).toEqual({
      status: "submitted",
      value: { verdict: "ship" },
    });
    expect(claim.admitted).toEqual([{ verdict: "ship" }]);
  });

  it("holding again for the same claim succeeds, and another claim or an ordinary expectation is busy", () => {
    const store = new StructuredOutputStore();
    expect(store.hold(THREAD, owner("a"), SCHEMA)).toBe("held");
    expect(store.hold(THREAD, owner("a"), SCHEMA)).toBe("held");
    expect(store.hold(THREAD, owner("b"), SCHEMA)).toBe("busy");

    const other = new StructuredOutputStore();
    other.expect(THREAD, SCHEMA);
    expect(other.hold(THREAD, owner("a"), SCHEMA)).toBe("busy");
  });

  it("an append failure answers not recorded and stores nothing, and the agent may submit again", async () => {
    const store = new StructuredOutputStore();
    let failing = true;
    const claim = owner("a", { admit: () => (failing ? "not-recorded" : "accepted") });
    store.hold(THREAD, claim, SCHEMA);

    expect(await submit(store, claim.turnId, { verdict: "ship" })).toMatchObject({
      status: "rejected",
      error: "not-recorded",
    });
    expect(store.read(THREAD)).toBeUndefined();
    expect(claim.admitted).toEqual([]);

    failing = false;
    expect(await submit(store, claim.turnId, { verdict: "ship" })).toMatchObject({
      status: "submitted",
    });
    expect(claim.admitted).toEqual([{ verdict: "ship" }]);
  });

  it("refuses output the owner's journal refuses as expired or already accepted", async () => {
    const store = new StructuredOutputStore();
    let answer: OwnedOutputAdmission = "expired";
    const claim = owner("a", { admit: () => answer });
    store.hold(THREAD, claim, SCHEMA);

    expect(await submit(store, claim.turnId, { verdict: "ship" })).toMatchObject({
      status: "rejected",
      error: "expired",
    });
    answer = "already-accepted";
    expect(await submit(store, claim.turnId, { verdict: "hold" })).toMatchObject({
      status: "rejected",
      error: "already-accepted",
    });
    expect(store.read(THREAD)).toBeUndefined();
  });

  it("validates the redacted value and says a secret was withheld", async () => {
    const store = new StructuredOutputStore();
    const claim = owner("a", {
      redact: (value) => ({
        status: "redacted",
        value: JSON.parse(JSON.stringify(value).replaceAll("ship", "[withheld]")),
        withheld: JSON.stringify(value).includes("ship"),
      }),
    });
    store.hold(THREAD, claim, SCHEMA);

    const refused = await submit(store, claim.turnId, { verdict: "ship" });
    expect(refused).toMatchObject({ status: "rejected", error: "schema-validation-failed" });
    expect(JSON.stringify(refused)).toContain("secret in it was withheld");
    expect(store.lastErrors(THREAD, claim.key)?.length).toBeGreaterThan(0);
    expect(claim.admitted).toEqual([]);

    expect(await submit(store, claim.turnId, { verdict: "hold" })).toMatchObject({
      status: "submitted",
      value: { verdict: "hold" },
    });
  });

  it("refuses a value whose keys would hold a secret, and one over the owner's size", async () => {
    const store = new StructuredOutputStore();
    const claim = owner("a", {
      maxValueBytes: 40,
      redact: (value) =>
        JSON.stringify(value).includes("token")
          ? { status: "refused", code: "secret-in-key", message: "A key holds a secret." }
          : { status: "redacted", value, withheld: false },
    });
    store.hold(THREAD, claim, { type: "object" });

    expect(await submit(store, claim.turnId, { token: "x" })).toMatchObject({
      status: "rejected",
      error: "secret-in-key",
    });
    expect(await submit(store, claim.turnId, { verdict: "x".repeat(60) })).toMatchObject({
      status: "rejected",
      error: "output-too-large",
    });
    expect(claim.admitted).toEqual([]);
  });

  it("a port bound to a claim never fills an expectation a later writer installed", async () => {
    const store = new StructuredOutputStore();
    const claim = owner("a");
    store.hold(THREAD, claim, SCHEMA);
    const port = createStructuredOutputHostPort(THREAD, store, { turnId: claim.turnId });

    store.release(THREAD, claim.key);
    store.expect(THREAD, SCHEMA);

    expect(await port?.submit(JSON.stringify({ verdict: "ship" }))).toMatchObject({
      status: "rejected",
      error: "stale-output",
    });
    expect(store.read(THREAD)?.output).toBeUndefined();
  });

  it("after release a stale submission is refused and other writers work again", async () => {
    const store = new StructuredOutputStore();
    const claim = owner("a");
    store.hold(THREAD, claim, SCHEMA);
    store.release(THREAD, owner("b").key);
    expect(store.isHeld(THREAD)).toBe(true);

    store.release(THREAD, claim.key);
    expect(await submit(store, claim.turnId, { verdict: "ship" })).toBe("no-tool");

    store.expect(THREAD, SCHEMA);
    expect(store.submit(THREAD, JSON.stringify({ verdict: "ship" }))).toMatchObject({
      status: "accepted",
    });
    expect(store.hold(THREAD, owner("b"), SCHEMA)).toBe("busy");
  });

  it("offers no tool to another turn while a claim holds the thread", async () => {
    const store = new StructuredOutputStore();
    store.hold(THREAD, owner("a", { turnId: "turn-a" }), SCHEMA);

    expect(createStructuredOutputHostPort(THREAD, store, { turnId: "turn-b" })).toBeUndefined();
    expect(createStructuredOutputHostPort(THREAD, store)).toBeUndefined();
    expect(store.submit(THREAD, JSON.stringify({ verdict: "ship" }))).toMatchObject({
      status: "rejected",
    });
  });

  it("existing writers behave as before on targets nobody holds", async () => {
    const store = new StructuredOutputStore({ clock: () => "2026-12-14T00:00:00.000Z" });
    store.expect(THREAD, SCHEMA);
    const waited = store.waitForOutput(THREAD, 1_000);
    const port = createStructuredOutputHostPort(THREAD, store, { turnId: "any-turn" });

    expect(await port?.submit(JSON.stringify({ verdict: "hold" }))).toEqual({
      status: "submitted",
      value: { verdict: "hold" },
    });
    expect(await waited).toEqual({ submitted: true, output: { verdict: "hold" } });
    store.clear(THREAD);
    expect(store.hasExpectedSchema(THREAD)).toBe(false);
  });
});
