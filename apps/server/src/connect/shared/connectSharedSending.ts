// Sends a version of a shared artifact: what it shows first, each thing in
// pieces, then its text, locked with the key that counts by then, and at last
// the entry that names them. docs/design/connect-shared-artifacts.md, "The
// files" and "What goes along", owns the rules.

import { open } from "node:fs/promises";
import {
  CONNECT_SHARED_PIECE_BYTES,
  type ConnectSharedFile,
  type ConnectSharedThing,
} from "@octant/contracts/connect-shared";
import {
  CONNECT_SHARED_VERSION_FORMAT,
  type ConnectSharedArtifact,
  type ConnectSharedShown,
  type ConnectSharedVersionText,
} from "@octant/contracts/connect-shared-version";
import { writeSharedNumbers, type SharedBook } from "@octant/domain/connect-shared-book";
import type { LibraryVault } from "../library/connectLibraryVault";
import type { ConnectSharedClient } from "./connectSharedClient";
import type { SharedComputer } from "./connectSharedComputer";
import {
  lockSharedPiece,
  lockSharedText,
  newSharedSecret,
  sharedPieceBytes,
  sharedPiecesOf,
  sharedThingIs,
  type SharedLockedFile,
  type SharedThingContent,
} from "./connectSharedFiles";
import { sharedBringsAt, type SharedStore } from "./connectSharedStore";
import type { SharedStop, SharedSync } from "./connectSharedSync";

/** Something that a version shows, by the name that the share has for it. */
export interface SharedShowing extends SharedThingContent {
  readonly name: string;
  /** Its locked pieces, which are at the service. Without them it has to be in the book already. */
  readonly files?: ReadonlyArray<ConnectSharedFile>;
}

/** A version as it goes to the others. */
export interface SharedGoing {
  readonly artifact: ConnectSharedArtifact;
  /** By which the owner's other computers find it among their own. */
  readonly own?: string;
  /** The entry of the version that it goes on from. Nothing where it is the first. */
  readonly after: string | undefined;
  readonly shows: ReadonlyArray<SharedShowing>;
}

export type SharedSent =
  | { readonly status: "sent" }
  /** Another version came first. */
  | { readonly status: "behind" }
  /** Its text takes more than the file of a version may have. */
  | { readonly status: "too-large" }
  | SharedStop;

export async function sendSharedVersion(
  {
    client,
    computer,
    sync,
  }: {
    readonly client: Pick<ConnectSharedClient, "sendFile">;
    readonly computer: SharedComputer;
    readonly sync: SharedSync;
  },
  share: string,
  { after, artifact, own, shows }: SharedGoing,
  goesOn?: () => boolean,
): Promise<SharedSent> {
  let not: "behind" | "too-large" | undefined;
  let sent: SharedLockedFile | undefined;
  const stop = await sync.say(share, async (run) => {
    const { book } = run;
    not = book.versions.at(-1)?.entry === after ? undefined : "behind";
    if (not !== undefined) return undefined;
    const { brings, shown } = numbered(book, shows);
    const file = lockSharedText(run.coming, {
      format: CONNECT_SHARED_VERSION_FORMAT,
      share: book.share,
      ...(own === undefined ? {} : { own }),
      artifact,
      shows: shown,
    } satisfies ConnectSharedVersionText);
    if (file === undefined) {
      not = "too-large";
      return undefined;
    }
    const outcome = await client.sendFile(share, file, goesOn);
    if (outcome.status !== "done") return outcome;
    run.version({
      file: { digest: file.digest, bytes: file.bytes },
      ...(brings.length === 0 ? {} : { brings }),
      shows: writeSharedNumbers(shown.map(({ thing }) => thing)),
    });
    sent = file;
    return undefined;
  });
  if (stop !== undefined) return stop;
  if (not !== undefined) return { status: not };
  // So that this computer does not fetch what it has just sent.
  const at = computer.share(share)?.book.versions.at(-1);
  if (at !== undefined && sent !== undefined) computer.addText(share, at, sent.data);
  return { status: "sent" };
}

/** What a version shows by the numbers of the book, and what the book does not have yet. */
function numbered(
  { nextThing, share, things }: SharedBook,
  shows: ReadonlyArray<SharedShowing>,
): {
  readonly brings: ReadonlyArray<ConnectSharedThing>;
  readonly shown: ReadonlyArray<ConnectSharedShown>;
} {
  const numbers = new Map(Object.entries(things).map(([number, { is }]) => [is, Number(number)]));
  const brings: ConnectSharedThing[] = [];
  const shown = shows.flatMap(({ files, name, ...thing }) => {
    const is = sharedThingIs(share, thing);
    const had = numbers.get(is);
    // It went out of the book meanwhile, and is brought once more with a later version.
    if (had === undefined && files === undefined) return [];
    const number = had ?? nextThing + brings.length;
    if (had === undefined && files !== undefined) {
      numbers.set(is, number);
      brings.push({ is, files });
    }
    return [{ name, ...thing, thing: number } as ConnectSharedShown];
  });
  return { brings, shown };
}

// What a version shows.

/** Something in a file on this computer. */
export interface SharedSource {
  readonly sha256: string;
  readonly bytes: number;
  readonly path: string;
}

type Brought = Required<Pick<SharedShowing, "files" | "secret">>;

/** What was sent of something so far. */
interface Bringing extends Brought {
  /** When the first piece of it was. */
  readonly at: number;
}

/** The service drops after a day what no entry names, and the entry comes after the last piece. */
const COUNTS_MS = 20 * 60 * 60 * 1000;

export type SharedBringing =
  | (Brought & { readonly status: "there" })
  /** Something else goes first. What was sent of it counts for a while. */
  | { readonly status: "waits" }
  /** The disk does not have it any more. */
  | { readonly status: "unread" }
  | SharedStop;

/** Sends the things that versions show, and remembers what it sent until an entry names it. */
export class SharedBrings {
  readonly #client: Pick<ConnectSharedClient, "sendFile">;
  readonly #store: SharedStore;
  readonly #vault: LibraryVault;
  readonly #now: () => number;

  constructor(options: {
    readonly client: Pick<ConnectSharedClient, "sendFile">;
    readonly store: SharedStore;
    readonly vault: LibraryVault;
    readonly now: () => number;
  }) {
    const { client, now, store, vault } = options;
    this.#client = client;
    this.#store = store;
    this.#vault = vault;
    this.#now = now;
  }

  /** All of it, where that is there already. */
  there(share: string, thing: Omit<SharedSource, "path">): Brought | undefined {
    const begun = this.#begun(share, thing);
    return begun !== undefined && begun.files.length === sharedPiecesOf(thing)
      ? { files: begun.files, secret: begun.secret }
      : undefined;
  }

  /** `goesOn` is asked before each piece but the first. */
  async bring(
    share: string,
    { path, ...content }: SharedSource,
    goesOn: () => boolean,
  ): Promise<SharedBringing> {
    const begun = this.#begun(share, content);
    const { at, secret } = begun ?? { at: this.#now(), secret: newSharedSecret() };
    const files = [...(begun?.files ?? [])];
    const thing = { ...content, secret };
    for (let isFirst = true; files.length < sharedPiecesOf(thing); isFirst = false) {
      if (!isFirst && !goesOn()) return { status: "waits" };
      const data = await pieceOf(path, thing, files.length);
      if (data === undefined) return { status: "unread" };
      const file = lockSharedPiece(share, thing, files.length, data);
      const outcome = await this.#client.sendFile(share, file, goesOn);
      if (outcome.status !== "done") return outcome;
      files.push({ digest: file.digest, bytes: file.bytes });
      const now: Bringing = { at, secret, files };
      const name = nameOf(share, content);
      this.#store.kept.setSecret(this.#vault, name, Buffer.from(JSON.stringify(now), "utf8"));
    }
    return { status: "there", files, secret };
  }

  /** An entry names it, or nothing shows it any more. */
  forget(share: string, thing: Omit<SharedSource, "path">): void {
    this.#store.kept.forgetSecret(nameOf(share, thing));
  }

  #begun(share: string, thing: Omit<SharedSource, "path">): Bringing | undefined {
    const kept = this.#store.kept.secret(this.#vault, nameOf(share, thing));
    if (kept === undefined) return undefined;
    const begun = JSON.parse(kept.toString("utf8")) as Bringing;
    // The very same files go once more, since they are locked the same way.
    return this.#now() - begun.at < COUNTS_MS ? begun : { ...begun, at: this.#now(), files: [] };
  }
}

const nameOf = (share: string, { bytes, sha256 }: Omit<SharedSource, "path">): string =>
  `${sharedBringsAt(share)}${sha256}/${String(bytes)}`;

/** Nothing where the file does not go that far, or is not there. */
async function pieceOf(
  path: string,
  thing: Pick<SharedThingContent, "bytes">,
  piece: number,
): Promise<Buffer | undefined> {
  const file = await open(path, "r").catch(() => undefined);
  if (file === undefined) return undefined;
  try {
    const data = Buffer.alloc(sharedPieceBytes(thing, piece));
    const from = piece * CONNECT_SHARED_PIECE_BYTES;
    const { bytesRead } = await file.read(data, 0, data.byteLength, from);
    return bytesRead === data.byteLength ? data : undefined;
  } catch {
    return undefined;
  } finally {
    await file.close();
  }
}
