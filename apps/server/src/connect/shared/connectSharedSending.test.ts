// How what a version shows is sent piece by piece, and what counts of that
// when it goes on later.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONNECT_SHARED_PIECE_BYTES } from "@octant/contracts/connect-shared";
import { afterEach, describe, expect, it } from "vitest";
import type { ProviderCredentialStore } from "../../providers/credentialBrokerClient";
import { digestOf, picture } from "../library/connectLibraryService.test-support";
import { LibraryVault } from "../library/connectLibraryVault";
import { openSharedPiece, type SharedLockedFile } from "./connectSharedFiles";
import { SharedBrings, type SharedBringing } from "./connectSharedSending";
import { SharedStore } from "./connectSharedStore";

const HOUR = 60 * 60 * 1_000;
const SHARE = "5a".repeat(16);

const cleanUp: Array<() => void> = [];
afterEach(() => cleanUp.splice(0).forEach((each) => each()));

/** A thing of three pieces, and what was sent of it. */
async function threePieces() {
  const folder = mkdtempSync(join(tmpdir(), "octant-shared-sending-"));
  const store = new SharedStore(join(folder, "shares"));
  cleanUp.push(() => {
    store.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const vault = await LibraryVault.make({
    set: async () => undefined,
  } as never as ProviderCredentialStore);
  const bytes = Buffer.from(picture(2 * CONNECT_SHARED_PIECE_BYTES + 1_000));
  const path = join(folder, "film");
  writeFileSync(path, bytes);
  const at = { now: 0, sent: [] as SharedLockedFile[] };
  const client = {
    sendFile: async (_share: string, file: SharedLockedFile) => {
      at.sent.push(file);
      return { status: "done" } as const;
    },
  };
  // Each time as after a start: what counts is what lies on the disk.
  const brings = () => new SharedBrings({ client, store, vault, now: () => at.now });
  const thing = { sha256: digestOf(bytes), bytes: bytes.byteLength, path };
  const bring = async (pieces = 9): Promise<SharedBringing> => {
    let more = pieces;
    return await brings().bring(SHARE, thing, () => (more -= 1) > 0);
  };
  const { path: _path, ...what } = thing;
  return { at, bring, brings, bytes, path, what };
}
const filesOf = (sent: ReadonlyArray<SharedLockedFile>) => sent.map(({ digest }) => digest);

describe("something that a version shows", () => {
  it("goes piece by piece, and goes on where it stopped", async () => {
    const { at, bring, brings, bytes, what } = await threePieces();
    expect(await bring(1)).toEqual({ status: "waits" });
    expect(brings().there(SHARE, what)).toBeUndefined();
    at.now += 20 * HOUR - 1;
    const done = await bring();
    if (done.status !== "there") throw new Error(done.status);
    expect(at.sent).toHaveLength(3);
    expect(done.files.map(({ digest }) => digest)).toEqual(filesOf(at.sent));
    const { files, secret } = done;
    expect(brings().there(SHARE, what)).toEqual({ files, secret });
    const whole = at.sent.map(({ data }, piece) =>
      openSharedPiece(SHARE, { ...what, secret }, piece, data),
    );
    expect(Buffer.concat(whole as Buffer[]).equals(bytes)).toBe(true);
    // All of it is there, so nothing is sent.
    expect(await bring()).toEqual(done);
    expect(at.sent).toHaveLength(3);
    brings().forget(SHARE, what);
    expect(brings().there(SHARE, what)).toBeUndefined();
  });

  it("goes once more as the very same files when the service may have dropped the first of them", async () => {
    const { at, bring, brings, what } = await threePieces();
    const done = await bring();
    at.now += 20 * HOUR;
    expect(brings().there(SHARE, what)).toBeUndefined();
    const before = filesOf(at.sent.splice(0));
    expect(await bring()).toEqual(done);
    expect(filesOf(at.sent)).toEqual(before);
    expect(brings().there(SHARE, what)).toBeDefined();
  });

  it("is not sent where its file is shorter by now, or gone", async () => {
    const { at, bring, bytes, path } = await threePieces();
    expect(await bring(2)).toEqual({ status: "waits" });
    writeFileSync(path, bytes.subarray(0, 100));
    expect(await bring()).toEqual({ status: "unread" });
    rmSync(path);
    expect(await bring()).toEqual({ status: "unread" });
    expect(at.sent).toHaveLength(2);
  });
});
