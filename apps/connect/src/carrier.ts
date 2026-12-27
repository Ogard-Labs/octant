import { totalmem } from "node:os";

const MIB = 1024 * 1024;

export interface CarrierLimits {
  /** What one account's connections may carry in a second, both ways together; Infinity for no limit. */
  readonly accountBytesPerSecond: number;
  /** What may wait here for one account's slow ends. */
  readonly accountQueuedBytes: number;
  /** What may wait here for everyone's. */
  readonly queuedBytes: number;
}

export const DEFAULT_ACCOUNT_MEGABITS = 200;
/** All that one computer can have on its way: 32 connections with a window of 1 MiB each way. */
const ACCOUNT_QUEUED_BYTES = 64 * MIB;

/** A quarter of the memory this service may use, so what waits never decides whether it keeps running. */
function memoryForQueues(): number {
  const total = totalmem();
  const allowed = process.constrainedMemory();
  return Math.min(512 * MIB, Math.floor((allowed > 0 ? Math.min(allowed, total) : total) / 4));
}

export const carrierLimits = (accountMegabits: number): CarrierLimits => ({
  accountBytesPerSecond: accountMegabits === 0 ? Infinity : (accountMegabits * 1_000_000) / 8,
  accountQueuedBytes: ACCOUNT_QUEUED_BYTES,
  queuedBytes: memoryForQueues(),
});

/** Both ends keep to a window of 1 MiB each way, so only one that does not has this much held back. */
const LINE_HELD_BYTES = 4 * MIB;
/** What a message that is held takes beside its bytes, so that a flood of tiny ones is counted too. */
const HELD_COST = 256;
/** What passing one on takes, counted as bytes: 12,000 tiny ones in a second are as much as an account may. */
const PASSED_COST = 2 * 1024;
/** An account that was quiet may carry this much of a second at once. */
const BURST_SECONDS = 0.5;
const PUMP_MS = 10;

type Message = string | Buffer;

const bytesIn = (message: Message): number =>
  typeof message === "string" ? Buffer.byteLength(message) : message.byteLength;
const heldFor = (message: Message): number => bytesIn(message) + HELD_COST;

/** One end of a connection, as far as carrying goes. */
export interface CarrierEnd {
  /** 0 when the message was dropped. */
  send(message: Message): number;
  getBufferedAmount(): number;
}

/** A connection with both its ends. */
export interface CarrierLine {
  readonly accountId: string;
  readonly ends: readonly [CarrierEnd, CarrierEnd];
  /** Ends the connection; it is released before this returns. */
  readonly end: () => void;
  /** The same for one that ended well, once all it held was let through. */
  readonly finished: () => void;
}

interface Held {
  readonly to: CarrierEnd;
  readonly message: Message;
}

interface LineLoad {
  readonly line: CarrierLine;
  readonly account: AccountLoad;
  held: Held[];
  heldBytes: number;
  /** One end is gone, and what it sent is still on its way to the other. */
  finishing: boolean;
  /** What waits here for its two ends, as last measured. */
  queued: number;
}

interface AccountLoad {
  readonly lines: Set<LineLoad>;
  queued: number;
  carried: number;
  /** What it may still carry now; below zero it waits. */
  allowance: number;
  allowedAt: number;
  /** Those with something held back, the one whose turn it is first. */
  readonly waiting: Set<LineLoad>;
  /** What is about to be carried another way than over a connection. */
  spending: number;
}

/**
 * Passes messages between joined ends, unread. What one account sends too fast
 * is held back and let through in turns, so it slows that account and nobody
 * else. What waits for slow ends is counted for each account and for all: past
 * a limit, the connection that holds most of it ends.
 */
export class Carrier {
  readonly #limits: CarrierLimits;
  readonly #now: () => number;
  readonly #burst: number;
  readonly #lines = new Map<CarrierLine, LineLoad>();
  readonly #accounts = new Map<string, AccountLoad>();
  readonly #slowed = new Set<AccountLoad>();
  readonly #met: (what: "slowed" | "memory-full", accountId: string) => void;
  #queued = 0;
  #total = 0;
  #pump: ReturnType<typeof setTimeout> | undefined;

  constructor(
    limits: CarrierLimits,
    now: () => number = () => performance.now(),
    met: (what: "slowed" | "memory-full", accountId: string) => void = () => {},
  ) {
    this.#limits = limits;
    this.#met = met;
    this.#now = now;
    this.#burst = limits.accountBytesPerSecond * BURST_SECONDS;
  }

  /** What waits here for everyone's slow ends, in bytes. */
  get queued(): number {
    return this.#queued;
  }

  /** What was carried for everyone since the service started, in bytes. */
  get total(): number {
    return this.#total;
  }

  /** What each account with a connection has carried since its first one of late. */
  carried(): ReadonlyMap<string, number> {
    return new Map([...this.#accounts].map(([accountId, { carried }]) => [accountId, carried]));
  }

  #account(accountId: string): AccountLoad {
    const held = this.#accounts.get(accountId);
    if (held !== undefined) return held;
    const account: AccountLoad = {
      lines: new Set(),
      queued: 0,
      carried: 0,
      allowance: this.#burst,
      allowedAt: this.#now(),
      waiting: new Set(),
      spending: 0,
    };
    this.#accounts.set(accountId, account);
    return account;
  }

  /**
   * Counts what an account sends or reads without a connection, and what takes
   * as long as that. It waits until the account may carry something again, and
   * its connections go first.
   */
  async spend(accountId: string, bytes: number): Promise<void> {
    const account = this.#account(accountId);
    account.spending += 1;
    try {
      while (!this.#mayCarry(account)) {
        const seconds = -account.allowance / this.#limits.accountBytesPerSecond;
        await new Promise((resolve) => setTimeout(resolve, Math.min(1000, seconds * 1000 + 1)));
      }
      account.allowance -= bytes + PASSED_COST;
    } finally {
      account.spending -= 1;
    }
  }

  /** What was carried that way, for whoever looks at how much there is. */
  count(accountId: string, bytes: number): void {
    this.#account(accountId).carried += bytes;
    this.#total += bytes;
  }

  join(line: CarrierLine): void {
    const account = this.#account(line.accountId);
    const load: LineLoad = { line, account, held: [], heldBytes: 0, finishing: false, queued: 0 };
    account.lines.add(load);
    this.#lines.set(line, load);
  }

  carry(line: CarrierLine, to: CarrierEnd, message: Message): void {
    const load = this.#lines.get(line);
    if (load === undefined || load.finishing) return;
    const { account } = load;
    if (load.held.length === 0 && this.#mayCarry(account)) {
      if (!this.#send(load, to, message)) return;
    } else {
      load.held.push({ to, message });
      load.heldBytes += heldFor(message);
      if (load.heldBytes > LINE_HELD_BYTES) return this.#endsFull(line);
      account.waiting.add(load);
      if (!this.#slowed.has(account)) this.#met("slowed", line.accountId);
      this.#slowed.add(account);
      this.#pumpSoon();
      this.#measure(load);
    }
    this.#makeRoom(account);
  }

  /** An end took some of what waited for it. */
  drained(line: CarrierLine): void {
    const load = this.#lines.get(line);
    if (load !== undefined) this.#measure(load);
  }

  /**
   * One end left. Whether something it sent is still held back for the other:
   * then that is let through at the account's own speed, and the connection is
   * `finished` after it.
   */
  finishes(line: CarrierLine, left: CarrierEnd): boolean {
    const load = this.#lines.get(line);
    if (load === undefined) return false;
    load.held = load.held.filter(({ to }) => to !== left);
    load.heldBytes = load.held.reduce((sum, { message }) => sum + heldFor(message), 0);
    load.finishing = load.held.length > 0;
    this.#measure(load);
    return load.finishing;
  }

  /** Forgets a connection that ends, with what it held. */
  release(line: CarrierLine): void {
    const load = this.#lines.get(line);
    if (load === undefined) return;
    this.#lines.delete(line);
    const { account } = load;
    account.lines.delete(load);
    account.waiting.delete(load);
    account.queued -= load.queued;
    this.#queued -= load.queued;
  }

  /** An account is remembered for a while after its last connection, so opening another gives it no more. */
  sweep(): void {
    for (const [accountId, account] of this.#accounts) {
      const isIdle = account.lines.size === 0 && account.spending === 0;
      // One that has carried more than its share so far keeps that until it has made up for it.
      if (isIdle && this.#mayCarry(account)) this.#accounts.delete(accountId);
    }
  }

  stop(): void {
    clearTimeout(this.#pump);
  }

  #mayCarry(account: AccountLoad): boolean {
    if (this.#limits.accountBytesPerSecond === Infinity) return true;
    const now = this.#now();
    const earned = ((now - account.allowedAt) / 1000) * this.#limits.accountBytesPerSecond;
    account.allowance = Math.min(this.#burst, account.allowance + Math.max(0, earned));
    account.allowedAt = now;
    return account.allowance > 0;
  }

  #send(load: LineLoad, to: CarrierEnd, message: Message): boolean {
    const bytes = bytesIn(message);
    load.account.allowance -= bytes + PASSED_COST;
    load.account.carried += bytes;
    this.#total += bytes;
    if (to.send(message) === 0) {
      load.line.end();
      return false;
    }
    this.#measure(load);
    return true;
  }

  #measure(load: LineLoad): void {
    const [one, other] = load.line.ends;
    const queued = load.heldBytes + one.getBufferedAmount() + other.getBufferedAmount();
    load.account.queued += queued - load.queued;
    this.#queued += queued - load.queued;
    load.queued = queued;
  }

  #makeRoom(account: AccountLoad): void {
    const { accountQueuedBytes, queuedBytes } = this.#limits;
    while (account.queued > accountQueuedBytes) {
      const largest = this.#largestOf(account);
      // Measured again, some of it may be gone.
      if (largest !== undefined && account.queued > accountQueuedBytes) this.#endsFull(largest);
    }
    while (this.#queued > queuedBytes) {
      let most = account;
      for (const each of this.#accounts.values()) if (each.queued > most.queued) most = each;
      const largest = this.#largestOf(most);
      if (largest === undefined) return;
      if (this.#queued > queuedBytes) this.#endsFull(largest);
    }
  }

  #endsFull(line: CarrierLine): void {
    this.#met("memory-full", line.accountId);
    line.end();
  }

  /** The connection of an account for which most waits, with all of them measured again. */
  #largestOf(account: AccountLoad): CarrierLine | undefined {
    let largest: LineLoad | undefined;
    for (const load of account.lines) {
      this.#measure(load);
      if (largest === undefined || load.queued > largest.queued) largest = load;
    }
    return largest?.line;
  }

  #pumpSoon(): void {
    this.#pump ??= setTimeout(() => {
      this.#pump = undefined;
      for (const account of this.#slowed) {
        this.#letThrough(account);
        if (account.waiting.size === 0) this.#slowed.delete(account);
      }
      if (this.#slowed.size > 0) this.#pumpSoon();
    }, PUMP_MS);
  }

  /** One message from each connection in turn, so a large file does not hold back a word. */
  #letThrough(account: AccountLoad): void {
    while (this.#mayCarry(account)) {
      const [load] = account.waiting;
      if (load === undefined) return;
      account.waiting.delete(load);
      const next = load.held.shift();
      if (next === undefined) continue;
      load.heldBytes -= heldFor(next.message);
      if (!this.#send(load, next.to, next.message)) continue;
      if (load.held.length > 0) account.waiting.add(load);
      else if (load.finishing) load.line.finished();
    }
  }
}
