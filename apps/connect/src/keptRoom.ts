import type { ConnectStore } from "./store.ts";

const MIB = 1024 * 1024;
/** What stays free on the disk for all else here, and a part of it that only what is needed uses. */
const DISK_KEPT_FREE = 1024 * MIB;
const DISK_LAST = 256 * MIB;

/**
 * The room that locked files take: each account's own, and that of all of them
 * on one disk. An artifact library and the shares of an account count together.
 */
export class KeptRoom {
  readonly #store: ConnectStore;
  /** What the disk is writing, which nothing else counts yet. */
  #coming = 0;
  readonly #comingFor = new Map<string, number>();
  /** In-flight guest bytes being written against an owner's room, overall and per guest. */
  readonly #comingOthers = new Map<string, number>();
  readonly #comingByGuest = new Map<string, number>();

  constructor(store: ConnectStore) {
    this.#store = store;
  }

  /** The most an account may keep. One without a limit still has no more than there is for all of them. */
  mostOf(accountId: string): number {
    const { allowances, library } = this.#store;
    return Math.min(allowances.of(accountId).room, library.rules().allBytes);
  }

  /** Whether an account may keep so much more. `credit` offsets an open predecessor share being replaced. */
  fits(accountId: string, bytes: number, credit = 0): boolean {
    const store = this.#store;
    const kept = store.keptBytes(accountId) + (this.#comingFor.get(accountId) ?? 0);
    return (
      kept + bytes - Math.max(0, credit) <= store.allowances.of(accountId).room &&
      store.keptBytesOfAll() + this.#coming + bytes <= store.library.rules().allBytes &&
      this.#free() - bytes >= DISK_KEPT_FREE
    );
  }

  /** In-flight bytes currently reserved by all guests of `ownerId`, and by `guestId` alone. */
  comingOthers(ownerId: string, guestId: string): { readonly all: number; readonly one: number } {
    return {
      all: this.#comingOthers.get(ownerId) ?? 0,
      one: this.#comingByGuest.get(`${ownerId}\0${guestId}`) ?? 0,
    };
  }

  /** Whether the disk still has so much for what has to fit when nothing else does. */
  fitsLast(bytes: number): boolean {
    return this.#free() - bytes >= DISK_LAST;
  }

  #free(): number {
    return this.#store.library.disk.free() - this.#coming;
  }

  /** Counts it while the disk writes it, so nobody else takes the same room. Answers what gives it back. */
  take(accountId: string, bytes: number, fromAccountId?: string): () => void {
    this.#change(accountId, bytes, fromAccountId);
    return () => this.#change(accountId, -bytes, fromAccountId);
  }

  #change(accountId: string, bytes: number, fromAccountId?: string): void {
    this.#coming += bytes;
    const coming = (this.#comingFor.get(accountId) ?? 0) + bytes;
    if (coming > 0) this.#comingFor.set(accountId, coming);
    else this.#comingFor.delete(accountId);
    if (fromAccountId !== undefined && fromAccountId !== accountId) {
      const others = (this.#comingOthers.get(accountId) ?? 0) + bytes;
      if (others > 0) this.#comingOthers.set(accountId, others);
      else this.#comingOthers.delete(accountId);
      const guestKey = `${accountId}\0${fromAccountId}`;
      const one = (this.#comingByGuest.get(guestKey) ?? 0) + bytes;
      if (one > 0) this.#comingByGuest.set(guestKey, one);
      else this.#comingByGuest.delete(guestKey);
    }
  }
}
