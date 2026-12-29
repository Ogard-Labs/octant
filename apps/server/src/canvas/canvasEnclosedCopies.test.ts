import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { canvasShown, type CanvasEnclosedCopies, type CanvasShown } from "./canvasEnclosedCopies";
import type { CanvasEnclosureFound } from "./canvasEnclosureStore";

const bytesOf = (text: string) => new TextEncoder().encode(text);
const digestOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const KEPT = bytesOf("as it was when the version was made");
const NOW = bytesOf("as it is on this computer now");
const MADE = "generated-image:11111111-1111-4111-8111-111111111111";
const FILE = "project-file:screens/home.png";

const missing: CanvasShown = { status: "unavailable", reason: "missing" };
const changed: CanvasShown = { status: "unavailable", reason: "changed" };
const now: CanvasShown = { status: "read", bytes: NOW };
const unsure: CanvasShown = { status: "read", bytes: NOW, isUnsure: true };
const kept: CanvasShown = { status: "read", bytes: KEPT };
const onItsWay: CanvasShown = { ...missing, onItsWay: true };

const here = (isOfVersion = true): CanvasEnclosureFound => ({
  status: "here",
  sha256: digestOf(KEPT),
  bytes: KEPT.byteLength,
  isOfVersion,
});
const said = (bytes: Uint8Array): CanvasEnclosureFound => ({
  status: "comes",
  said: { sha256: digestOf(bytes), bytes: bytes.byteLength },
});
const comes: CanvasEnclosureFound = { status: "comes" };

async function shown(given: {
  readonly name: string;
  readonly live: CanvasShown;
  readonly copy?: CanvasEnclosureFound;
  readonly isFromElsewhere?: boolean;
  readonly recorded?: string | null;
  readonly mostBytes?: number;
  /** Its file was lost since the store last looked. */
  readonly isLost?: boolean;
}) {
  const { copy, isFromElsewhere = false, isLost, mostBytes = 1_000, name, recorded } = given;
  const live = vi.fn(async () => given.live);
  const copies: CanvasEnclosedCopies = {
    isFromElsewhere,
    names: () => new Set([name]),
    find: (asked) => (asked === name ? copy : undefined),
    read: async (sha256) => (isLost === true || sha256 !== digestOf(KEPT) ? undefined : KEPT),
  };
  const outcome = await canvasShown({
    name,
    copies,
    live,
    refuses: (bytes) => (bytes.byteLength > mostBytes ? "too-large" : undefined),
    recorded,
  });
  return { outcome, live };
}

describe("canvasShown", () => {
  it("shows what Octant has here where nothing is kept with the artifact", async () => {
    for (const live of [now, unsure, missing]) {
      expect((await shown({ name: MADE, live })).outcome).toBe(live);
      const without = canvasShown({
        name: MADE,
        copies: undefined,
        live: async () => live,
        refuses: () => undefined,
      });
      expect(await without).toBe(live);
    }
  });

  it("shows a picture that was made here from here, and its copy once that is gone", async () => {
    expect((await shown({ name: MADE, live: now, copy: here() })).outcome).toBe(now);
    for (const copy of [here(), here(false)]) {
      expect((await shown({ name: MADE, live: missing, copy })).outcome).toEqual(kept);
    }
    const tooLarge = await shown({ name: MADE, live: missing, copy: here(), mostBytes: 3 });
    expect(tooLarge.outcome).toEqual({ status: "unavailable", reason: "too-large" });
  });

  it("says that something is on its way for as long as it may come", async () => {
    for (const copy of [comes, said(KEPT)]) {
      expect((await shown({ name: MADE, live: missing, copy })).outcome).toEqual(onItsWay);
      expect((await shown({ name: MADE, live: now, copy })).outcome).toBe(now);
    }
    // Its file went missing on this computer's disk, which nothing brings back by itself.
    const lost = await shown({ name: MADE, live: missing, copy: here(), isLost: true });
    expect(lost.outcome).toEqual(missing);
  });

  it("never shows another computer's Project file for one that is here by its path", async () => {
    const elsewhere = { name: FILE, isFromElsewhere: true, live: now };
    const known = await shown({ ...elsewhere, copy: here() });
    expect(known.outcome).toEqual(kept);
    expect(known.live).not.toHaveBeenCalled();
    expect((await shown({ ...elsewhere, copy: said(KEPT) })).outcome).toEqual(onItsWay);
    // Its computer has not said yet which it was.
    for (const live of [now, missing]) {
      expect((await shown({ ...elsewhere, live, copy: comes })).outcome).toEqual(onItsWay);
    }
    const lost = { ...elsewhere, copy: here(), isLost: true };
    expect((await shown(lost)).outcome).toEqual(missing);
    // Both have the same file, so nothing has to come.
    expect((await shown({ ...elsewhere, copy: said(NOW) })).outcome).toEqual(now);
    expect((await shown({ ...lost, live: kept })).outcome).toEqual(kept);
    // Nobody says any more which it was, as before pictures went along.
    expect((await shown(elsewhere)).outcome).toBe(now);
  });

  it("shows a file that changed since as its version had it", async () => {
    const compared = { name: FILE, live: changed, recorded: digestOf(KEPT) };
    for (const copy of [here(), here(false)]) {
      expect((await shown({ ...compared, copy })).outcome).toEqual(kept);
    }
    // What a later version showed by that name is not what this one did.
    for (const recorded of [digestOf(NOW), ""]) {
      const of = { ...compared, recorded };
      expect((await shown({ ...of, copy: here(false) })).outcome).toEqual(changed);
      expect((await shown({ ...of, copy: here() })).outcome).toEqual(kept);
    }
  });

  it("marks what nobody can say that the version showed", async () => {
    const unrecorded = { name: FILE, live: unsure, recorded: null };
    expect((await shown({ ...unrecorded, copy: here() })).outcome).toEqual(kept);
    expect((await shown({ ...unrecorded, copy: here(false) })).outcome).toBe(unsure);
    expect((await shown({ ...unrecorded, copy: comes })).outcome).toBe(unsure);
    expect((await shown({ ...unrecorded, live: missing, copy: here(false) })).outcome).toEqual({
      ...kept,
      isUnsure: true,
    });
  });
});
