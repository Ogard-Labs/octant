import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { anyOnItsWay, askUntilHere, keepIfSame } from "./askUntilHere";

const here = { status: "resolved", data: "AA==" } as const;
const comes = { status: "unavailable", reason: "missing", onItsWay: true } as const;
type Answer = ReadonlyArray<typeof here | typeof comes>;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function asking(...answers: ReadonlyArray<Answer | "fails" | undefined>) {
  const told: Answer[] = [];
  const failed = vi.fn();
  let asked = 0;
  const ask = vi.fn(async () => {
    const answer = answers[Math.min(asked, answers.length - 1)];
    asked += 1;
    if (answer === "fails") throw new Error("Nobody answers.");
    return answer;
  });
  const stop = askUntilHere<Answer>({
    ask,
    isOnItsWay: anyOnItsWay,
    told: (answer) => told.push(answer),
    failed,
  });
  /** How often it was asked, so many seconds after that. */
  const after = async (seconds: number) => {
    await vi.advanceTimersByTimeAsync(seconds * 1_000);
    return ask.mock.calls.length;
  };
  return { after, failed, stop, told };
}

describe("asking for what an artifact shows", () => {
  it("asks once where everything is here", async () => {
    const { after, told } = asking([here, here]);
    expect(await after(3_600)).toBe(1);
    expect(told).toEqual([[here, here]]);
  });

  it("asks again until the last of it has come, less and less often", async () => {
    const { after, told } = asking([here, comes], [here, comes], [here, comes], [here, here]);
    expect(await after(4)).toBe(1);
    expect(await after(1)).toBe(2);
    expect(await after(9)).toBe(2);
    expect(await after(1)).toBe(3);
    expect(await after(20)).toBe(4);
    expect(await after(3_600)).toBe(4);
    expect(told.at(-1)).toEqual([here, here]);
  });

  it("goes on asking a few times an hour for what does not come", async () => {
    const { after } = asking([comes]);
    const inTheFirstHour = await after(3_600);
    expect(inTheFirstHour).toBeLessThan(14);
    expect((await after(3_600)) - inTheFirstHour).toBe(6);
  });

  it("keeps what it was told when a later ask fails, and tries once more", async () => {
    const { after, failed, told } = asking([here, comes], "fails", undefined, [here, here]);
    expect(await after(3_600)).toBe(4);
    expect(told).toEqual([
      [here, comes],
      [here, here],
    ]);
    expect(failed).not.toHaveBeenCalled();
  });

  it("says that nothing came of it where the first ask fails", async () => {
    for (const answer of ["fails", undefined] as const) {
      const { after, failed, told } = asking(answer);
      expect(await after(3_600)).toBe(1);
      expect(failed).toHaveBeenCalledTimes(1);
      expect(told).toEqual([]);
    }
  });

  it("tells nothing more once it is stopped", async () => {
    const early = asking([here]);
    early.stop();
    expect(await early.after(60)).toBe(1);
    expect(early.told).toEqual([]);
    const later = asking([comes]);
    await later.after(1);
    later.stop();
    expect(await later.after(3_600)).toBe(1);
    expect(later.told).toHaveLength(1);
  });
});

it("keeps what is drawn already where the answer says the same", () => {
  const before: Answer = [here, comes];
  expect(keepIfSame(before, [{ ...here }, { ...comes }])).toBe(before);
  const others: ReadonlyArray<Answer> = [[here], [here, here], [comes, here], []];
  for (const now of others) expect(keepIfSame(before, now)).toBe(now);
  expect(keepIfSame<object>([{ a: 1 }], [{ a: 1, b: 2 }])).toEqual([{ a: 1, b: 2 }]);
  expect(keepIfSame<object>([{ a: 1, b: 2 }], [{ a: 1 }])).toEqual([{ a: 1 }]);
  const first: Answer = [here];
  expect(keepIfSame(undefined, first)).toBe(first);
});
