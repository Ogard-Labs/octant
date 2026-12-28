import { describe, expect, test } from "bun:test";
import { Carrier, carrierLimits, type CarrierLimits, type CarrierLine } from "./carrier.ts";

const MIB = 1024 * 1024;
const FREE: CarrierLimits = {
  accountBytesPerSecond: Infinity,
  accountQueuedBytes: Infinity,
  queuedBytes: Infinity,
};

/** An end that keeps what it is sent until it is read. */
class End {
  readonly got: Array<string | Buffer> = [];
  queued = 0;
  reads = true;

  send(message: string | Buffer): number {
    this.got.push(message);
    if (!this.reads) this.queued += message.length;
    return 1;
  }

  getBufferedAmount(): number {
    return this.queued;
  }
}

function line(carrier: Carrier, accountId: string) {
  const device = new End();
  const computer = new End();
  let ended = false;
  let finished = false;
  const made: CarrierLine = {
    accountId,
    ends: [device, computer],
    end: () => {
      ended = true;
      carrier.release(made);
    },
    finished: () => {
      finished = true;
      carrier.release(made);
    },
  };
  carrier.join(made);
  return {
    line: made,
    device,
    computer,
    ended: () => ended,
    finished: () => finished,
    toDevice: (bytes: number) => carrier.carry(made, device, Buffer.alloc(bytes)),
  };
}

describe("what waits for slow ends", () => {
  test("ends the connection that holds most of an account's, and no other's", () => {
    const carrier = new Carrier({ ...FREE, accountQueuedBytes: 4 * MIB });
    const [small, large, last] = [line(carrier, "a"), line(carrier, "a"), line(carrier, "a")];
    const other = line(carrier, "b");
    for (const each of [small, large, last, other]) each.device.reads = false;
    small.toDevice(MIB);
    large.toDevice(2 * MIB);
    other.toDevice(3 * MIB);
    expect([small, large, last, other].some((each) => each.ended())).toBe(false);
    last.toDevice(1.5 * MIB);
    expect([small, large, last, other].map((each) => each.ended())).toEqual([
      false,
      true,
      false,
      false,
    ]);
    expect(carrier.queued).toBe(5.5 * MIB);
    carrier.stop();
  });

  test("ends nothing for what was read meanwhile", () => {
    const carrier = new Carrier({ ...FREE, accountQueuedBytes: 2 * MIB });
    const [first, second] = [line(carrier, "a"), line(carrier, "a")];
    for (const each of [first, second]) each.device.reads = false;
    first.toDevice(1.5 * MIB);
    first.device.queued = 0;
    second.toDevice(1.5 * MIB);
    expect([first.ended(), second.ended()]).toEqual([false, false]);
    expect(carrier.queued).toBe(1.5 * MIB);
    carrier.stop();
  });

  test("takes from the account with most waiting when all together is too much", () => {
    const carrier = new Carrier({ ...FREE, queuedBytes: 6 * MIB });
    const greedy = [line(carrier, "a"), line(carrier, "a"), line(carrier, "a")];
    const modest = line(carrier, "b");
    for (const each of [...greedy, modest]) each.device.reads = false;
    for (const each of greedy) each.toDevice(1.75 * MIB);
    modest.toDevice(1.8 * MIB);
    expect(modest.ended()).toBe(false);
    expect(greedy.filter((each) => each.ended())).toHaveLength(1);
    carrier.stop();
  });

  test("counts nothing for a connection that ended", () => {
    const carrier = new Carrier(FREE);
    const only = line(carrier, "a");
    only.device.reads = false;
    only.toDevice(MIB);
    carrier.release(only.line);
    expect(carrier.queued).toBe(0);
    carrier.sweep();
    carrier.stop();
  });
});

describe("an account's own speed", () => {
  test("holds back only the account that sends too much, and serves its connections in turn", () => {
    let now = 0;
    // A burst of half a megabyte.
    const carrier = new Carrier({ ...FREE, accountBytesPerSecond: MIB }, () => now);
    const [file, word] = [line(carrier, "a"), line(carrier, "a")];
    const other = line(carrier, "b");
    for (let part = 0; part < 20; part += 1) file.toDevice(64 * 1024);
    const passed = file.device.got.length;
    expect(passed).toBeLessThanOrEqual(9);
    expect(carrier.queued).toBe((20 - passed) * (64 * 1024 + 256));
    word.toDevice(5);
    other.toDevice(5);
    expect(word.device.got).toHaveLength(0);
    expect(other.device.got).toHaveLength(1);
    now += 150;
    return Bun.sleep(40).then(() => {
      // The word waited for one part of the file, not for all of them.
      expect(word.device.got).toHaveLength(1);
      expect(file.device.got.length).toBeLessThan(20);
      carrier.stop();
    });
  });

  test("counts empty messages too, and forgets an account only once it is gone a while", () => {
    let now = 0;
    const carrier = new Carrier({ ...FREE, accountBytesPerSecond: 64 * 1024 }, () => now);
    const first = line(carrier, "a");
    for (let sent = 0; sent < 1_000; sent += 1) first.toDevice(0);
    expect(first.device.got.length).toBeLessThan(200);
    carrier.release(first.line);
    const again = line(carrier, "a");
    again.toDevice(1);
    expect(again.device.got).toHaveLength(0);
    carrier.release(again.line);
    // Being gone for a moment does not make up for what it carried.
    carrier.sweep();
    const soon = line(carrier, "a");
    soon.toDevice(1);
    expect(soon.device.got).toHaveLength(0);
    carrier.release(soon.line);
    now += 60_000;
    carrier.sweep();
    const later = line(carrier, "a");
    later.toDevice(1);
    expect(later.device.got).toHaveLength(1);
    carrier.stop();
  });

  test("counts each message that is held back, however little is in it", () => {
    const carrier = new Carrier({ ...FREE, accountBytesPerSecond: 1_000 }, () => 0);
    for (const tiny of ["", "x", Buffer.alloc(0), Buffer.alloc(1)]) {
      const flood = line(carrier, "a");
      let sent = 0;
      for (; sent < 100_000 && !flood.ended(); sent += 1) {
        carrier.carry(flood.line, flood.device, tiny);
      }
      expect(flood.ended()).toBe(true);
      expect(sent).toBeLessThan(20_000);
    }
    const words = line(carrier, "a");
    carrier.carry(words.line, words.device, "€".repeat(MIB));
    expect(carrier.queued).toBeGreaterThan(3 * MIB);
    carrier.stop();
  });

  test("lets what was held back through at the same speed when its sender leaves", async () => {
    let now = 0;
    const carrier = new Carrier({ ...FREE, accountBytesPerSecond: MIB }, () => now);
    const file = line(carrier, "a");
    for (let part = 0; part < 20; part += 1) file.toDevice(64 * 1024);
    carrier.carry(file.line, file.computer, Buffer.alloc(5));
    const passed = file.device.got.length;
    expect(carrier.finishes(file.line, file.computer)).toBe(true);
    // Nothing more goes either way.
    file.toDevice(5);
    await Bun.sleep(30);
    expect(file.device.got).toHaveLength(passed);
    for (let turn = 0; turn < 20 && !file.finished(); turn += 1) {
      now += 100;
      await Bun.sleep(20);
    }
    expect(file.finished()).toBe(true);
    expect(now).toBeGreaterThan(600);
    expect(file.device.got).toHaveLength(20);
    expect(file.computer.got).toHaveLength(0);
    expect(carrier.queued).toBe(0);
    const quiet = line(carrier, "b");
    expect(carrier.finishes(quiet.line, quiet.device)).toBe(false);
    carrier.stop();
  });

  test("ends a connection whose ends keep to no window", () => {
    const carrier = new Carrier({ ...FREE, accountBytesPerSecond: 1_000 }, () => 0);
    const flood = line(carrier, "a");
    for (let sent = 0; sent < 100 && !flood.ended(); sent += 1) flood.toDevice(64 * 1024);
    expect(flood.ended()).toBe(true);
    expect(carrier.queued).toBe(0);
    carrier.stop();
  });

  test("zero megabits is no limit", () => {
    expect(carrierLimits(0).accountBytesPerSecond).toBe(Infinity);
    expect(carrierLimits(200).accountBytesPerSecond).toBe(25_000_000);
    expect(carrierLimits(200).queuedBytes).toBeLessThanOrEqual(512 * MIB);
  });
});
