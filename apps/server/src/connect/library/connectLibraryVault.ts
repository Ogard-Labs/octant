// The one secret of the artifact library that the host credential store holds
// for this computer: a key that locks every other one, which lie beside the
// files, and how far this computer's own row had come. A row that ends before
// that was put back from a backup, and does not go on.
// docs/design/connect-artifact-library.md, "The keys", owns the rules.

import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { Schema } from "effect";
import type { ProviderCredentialStore } from "../../providers/credentialBrokerClient";
import type { ConnectKept } from "../connectKept";

const NONCE_BYTES = 12;
const TAG_BYTES = 16;

const Mark = Schema.Struct({ row: Schema.String, number: Schema.Int });
/** The newest file of this computer's own that may have been sent. */
export type LibraryMark = typeof Mark.Type;

const Kept = Schema.Struct({
  format: Schema.Literal("octant.library-vault/1"),
  key: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/)),
  mark: Schema.optional(Mark),
});
const decode = Schema.decodeUnknownSync(Kept);

/** Under which a store has what the credential store calls its vault. */
const REF = "vault";

export class LibraryVault {
  readonly #credentials: ProviderCredentialStore;
  /** What the credential store calls it. */
  readonly ref: string;
  readonly #key: Buffer;
  #mark: LibraryMark | undefined;

  private constructor(
    credentials: ProviderCredentialStore,
    ref: string,
    kept: { readonly key: Buffer; readonly mark?: LibraryMark | undefined },
  ) {
    this.#credentials = credentials;
    this.ref = ref;
    this.#key = kept.key;
    this.#mark = kept.mark;
  }

  static async make(
    credentials: ProviderCredentialStore,
    ref: string = randomUUID(),
  ): Promise<LibraryVault> {
    const vault = new LibraryVault(credentials, ref, { key: randomBytes(32) });
    await vault.#save();
    return vault;
  }

  /**
   * The one that a store names, or a new one. What another locked is `lost`
   * for good when the credential store does not have that any more. Throws
   * where the credential store does not answer.
   */
  static async of(
    credentials: ProviderCredentialStore,
    kept: Pick<ConnectKept, "read" | "write">,
    lost: () => void,
  ): Promise<LibraryVault> {
    const ref = kept.read<string>(REF);
    if (ref !== undefined && (await credentials.has(ref))) {
      return await LibraryVault.open(credentials, ref);
    }
    if (ref !== undefined) lost();
    const made = randomUUID();
    // Written down first, so no key is left there that nothing here names.
    kept.write(REF, made);
    return await LibraryVault.make(credentials, made);
  }

  /** Throws where the credential store does not answer or has something else there. */
  static async open(credentials: ProviderCredentialStore, ref: string): Promise<LibraryVault> {
    const { key, mark } = decode(JSON.parse(await credentials.resolve(ref)));
    return new LibraryVault(credentials, ref, { key: Buffer.from(key, "base64url"), mark });
  }

  get mark(): LibraryMark | undefined {
    return this.#mark;
  }

  /** Before that file is sent. It never goes back within one row by itself. */
  async reach(mark: LibraryMark): Promise<void> {
    if (this.#mark?.row === mark.row && this.#mark.number >= mark.number) return;
    await this.#to(mark);
  }

  /** A new row, of which nothing was sent yet. */
  async begin(row: string): Promise<void> {
    if (this.#mark?.row !== row) await this.#to({ row, number: 0 });
  }

  /** The service said for certain that it has nothing past there. */
  async back(mark: LibraryMark): Promise<void> {
    if (this.#mark?.row === mark.row && this.#mark.number > mark.number) await this.#to(mark);
  }

  async #to(mark: LibraryMark): Promise<void> {
    const before = this.#mark;
    this.#mark = mark;
    try {
      await this.#save();
    } catch (error) {
      this.#mark = before;
      throw error;
    }
  }

  async #save(): Promise<void> {
    const kept = {
      format: "octant.library-vault/1",
      key: this.#key.toString("base64url"),
      ...(this.#mark === undefined ? {} : { mark: this.#mark }),
    } satisfies typeof Kept.Encoded;
    await this.#credentials.set(this.ref, JSON.stringify(kept));
  }

  /** `name` is what it is a secret of, and it opens under no other. */
  lock(name: string, secret: Uint8Array): Buffer {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv("aes-256-gcm", this.#key, nonce);
    cipher.setAAD(Buffer.from(name, "utf8"));
    return Buffer.concat([nonce, cipher.update(secret), cipher.final(), cipher.getAuthTag()]);
  }

  open(name: string, locked: Uint8Array): Buffer {
    const bytes = Buffer.from(locked);
    const decipher = createDecipheriv("aes-256-gcm", this.#key, bytes.subarray(0, NONCE_BYTES), {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(Buffer.from(name, "utf8"));
    decipher.setAuthTag(bytes.subarray(-TAG_BYTES));
    const body = decipher.update(bytes.subarray(NONCE_BYTES, -TAG_BYTES));
    return Buffer.concat([body, decipher.final()]);
  }
}
