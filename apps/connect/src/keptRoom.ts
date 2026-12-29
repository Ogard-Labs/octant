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

  constructor(store: ConnectStore) {
    this.#store = store;
  }

  /** The most an account may keep. One without a limit still has no more than there is for all of them. */
  mostOf(accountId: string): number {
    const { allowances, library } = this.#store;
    return Math.min(allowances.of(accountId).room, library.rules().allBytes);
  }

  /** Whether an account may keep so much more. */
  fits(accountId: string, bytes: number): boolean {
    const store = this.#store;
    const kept = store.keptBytes(accountId) + (this.#comingFor.get(accountId) ?? 0);
    return (
      kept + bytes <= store.allowances.of(accountId).room &&
      store.keptBytesOfAll() + this.#coming + bytes <= store.library.rules().allBytes &&
      this.#free() - bytes >= DISK_KEPT_FREE
    );
  }

  /** Whether the disk still has so much for what has to fit when nothing else does. */
  fitsLast(bytes: number): boolean {
    return this.#free() - bytes >= DISK_LAST;
  }

  #free(): number {
    return this.#store.library.disk.free() - this.#coming;
  }

  /** Counts it while the disk writes it, so nobody else takes the same room. Answers what gives it back. */
  take(accountId: string, bytes: number): () => void {
    this.#change(accountId, bytes);
    return () => this.#change(accountId, -bytes);
  }

  #change(accountId: string, bytes: number): void {
    this.#coming += bytes;
    const coming = (this.#comingFor.get(accountId) ?? 0) + bytes;
    if (coming > 0) this.#comingFor.set(accountId, coming);
    else this.#comingFor.delete(accountId);
  }
}
