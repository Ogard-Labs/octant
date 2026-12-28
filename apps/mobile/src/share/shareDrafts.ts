import { Schema } from "effect";
import { createExpoSecureStringStorage } from "../hosts/expoSecureStorage";
import { draftIsKept } from "../inbox/keptDrafts";
import type { KeptPairing } from "../inbox/keptThreads";
import { sealedFile } from "../outbox/sealedFile";
import { createSealedText } from "../outbox/sealedText";
import {
  isShareExpired,
  isShareUuid,
  SHARE_MAX_ITEMS,
  SHARE_MAX_STAGED_SHARES,
} from "./shareManifest";
import type { ValidatedStagedShare } from "./shareValidation";

const Delivery = Schema.Struct({
  threadId: Schema.String,
  messageId: Schema.String,
  attachmentIds: Schema.Array(Schema.String),
  attempted: Schema.Boolean,
  typedByPerson: Schema.Boolean,
});
export type ShareDelivery = typeof Delivery.Type;

const Draft = Schema.Struct({
  id: Schema.String,
  createdAt: Schema.String,
  hostId: Schema.String,
  hostKeyFingerprint: Schema.String,
  keyId: Schema.String,
  composing: Schema.Boolean,
  text: Schema.optionalKey(Schema.String),
  delivery: Schema.optionalKey(Delivery),
});
export type ShareDraft = typeof Draft.Type;
const isDraft = Schema.is(Draft);

export function sameSharePairing(draft: KeptPairing, host: KeptPairing): boolean {
  return (
    draft.hostId === host.hostId &&
    draft.hostKeyFingerprint === host.hostKeyFingerprint &&
    draft.keyId === host.keyId
  );
}

/** Never trust a thread or upload id from another app's shared manifest. */
export function newShareDelivery(files: number): ShareDelivery {
  return {
    threadId: globalThis.crypto.randomUUID(),
    messageId: globalThis.crypto.randomUUID(),
    attachmentIds: Array.from({ length: files }, () => globalThis.crypto.randomUUID()),
    attempted: false,
    typedByPerson: false,
  };
}

function safeToStore(draft: ShareDraft): ShareDraft {
  const { text, ...meta } = draft;
  if (text !== undefined && draftIsKept({ thread: draft.id, text })) return draft;
  // The original is still in OS staging. An edit that stays in memory cannot
  // vouch for any text restored in its place.
  return meta.delivery === undefined
    ? meta
    : {
        ...meta,
        delivery: { ...meta.delivery, typedByPerson: false },
      };
}

/**
 * The sending app owns this small companion to the native share cache. It
 * holds no bytes or file paths. Only the person tapping Send can use it.
 */
export class ShareDrafts {
  readonly #sealed: ReturnType<typeof createSealedText>;
  readonly #drafts = new Map<string, ShareDraft>();
  #loading: Promise<void> | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(sealed: ReturnType<typeof createSealedText>) {
    this.#sealed = sealed;
  }

  async load(): Promise<void> {
    this.#loading ??= this.#sealed
      .load()
      .then((text) => {
        if (text === null) return;
        const drafts: unknown = JSON.parse(text);
        if (!Array.isArray(drafts)) return;
        for (const draft of drafts.slice(-SHARE_MAX_STAGED_SHARES)) {
          if (!isDraft(draft) || !isShareUuid(draft.id)) continue;
          const d = draft.delivery;
          if (
            d &&
            (!isShareUuid(d.threadId) ||
              !isShareUuid(d.messageId) ||
              d.attachmentIds.length > SHARE_MAX_ITEMS ||
              !d.attachmentIds.every(isShareUuid))
          )
            continue;
          this.#drafts.set(draft.id, draft);
        }
      })
      .catch((e) => {
        this.#loading = undefined;
        throw e;
      });
    return this.#loading;
  }

  read(
    share: Pick<ValidatedStagedShare, "id" | "createdAt">,
    hosts: ReadonlyArray<KeptPairing>,
  ): ShareDraft | undefined {
    const draft = this.#drafts.get(share.id);
    return draft &&
      draft.createdAt === share.createdAt &&
      hosts.some((h) => sameSharePairing(draft, h))
      ? draft
      : undefined;
  }

  /** An incomplete host or staging read cannot revoke an in-flight send id. */
  sweep(hosts: ReadonlyArray<KeptPairing> | undefined, now: number): void {
    let changed = false;
    for (const draft of this.#drafts.values()) {
      if (
        isShareExpired(draft.createdAt, now) ||
        (hosts && !hosts.some((h) => sameSharePairing(draft, h)))
      ) {
        this.#drafts.delete(draft.id);
        changed = true;
      }
    }
    if (changed) void this.flush().catch(() => undefined);
  }

  remember(draft: ShareDraft): void {
    this.#drafts.delete(draft.id);
    this.#drafts.set(draft.id, draft);
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.flush().catch(() => undefined), 750);
  }

  forget(id: string): void {
    if (this.#drafts.delete(id)) void this.flush().catch(() => undefined);
  }

  flushPending(): void {
    if (this.#timer !== undefined) void this.flush().catch(() => undefined);
  }

  /** Always await this before leaving the phone for the first time. */
  flush(): Promise<void> {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    const drafts = [...this.#drafts.values()].map(safeToStore);
    return this.#sealed.keep(drafts.length === 0 ? undefined : JSON.stringify(drafts));
  }
}

let lives: ShareDrafts | undefined;
export function shareDrafts(): ShareDrafts {
  return (lives ??= new ShareDrafts(
    createSealedText({
      crypto: globalThis.crypto,
      file: sealedFile("share-drafts.v1.sealed"),
      storage: createExpoSecureStringStorage(),
      keyName: "octant.share-drafts.key.v1",
    }),
  ));
}
