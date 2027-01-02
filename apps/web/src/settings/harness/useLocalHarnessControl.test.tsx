import type { ShellSettings } from "@octant/contracts/shell";
import { defaultOctantHarnessSettings } from "@octant/domain/octant-harness-policy";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useLocalHarnessControl } from "./useLocalHarnessControl";

const BEFORE = defaultOctantHarnessSettings(true);

/** The harness on this computer, whose saves are answered when the test says so. */
function onThisComputer(readRefusal: () => string | undefined = () => undefined) {
  const saves: Array<{
    readonly sent: ShellSettings["octantHarness"];
    readonly answer: (taken: boolean) => void;
  }> = [];
  const save = (patch: Partial<ShellSettings>) =>
    new Promise<boolean>((answer) => {
      saves.push({ sent: patch.octantHarness, answer });
    });
  const view = renderHook(
    (octantHarness: typeof BEFORE) =>
      useLocalHarnessControl({
        settings: { octantHarness },
        save,
        providers: undefined,
        readRefusal,
      }),
    { initialProps: BEFORE },
  );
  const change = (next: Partial<typeof BEFORE>) =>
    act(() => {
      void view.result.current.onChange(next);
    });
  return { ...view, saves, change };
}

describe("Octant Harness's switch and limits on this computer", () => {
  it("shows every change at once, and starts the next from all of them", async () => {
    const { result, rerender, saves, change } = onThisComputer();
    change({ commandSeconds: 60 });
    // The window shows the change that is going out, and none of those behind it.
    rerender({ ...BEFORE, commandSeconds: 60 });
    change({ requestTries: 7 });
    change({ commandOutputKilobytes: 16 });

    const all = { ...BEFORE, commandSeconds: 60, requestTries: 7, commandOutputKilobytes: 16 };
    expect(result.current).toMatchObject({ settings: all, busy: true });
    expect(saves.map(({ sent }) => sent)).toEqual([
      { ...BEFORE, commandSeconds: 60 },
      { ...BEFORE, commandSeconds: 60, requestTries: 7 },
      all,
    ]);

    for (const { sent, answer } of saves) {
      await act(async () => answer(true));
      rerender(sent ?? BEFORE);
      expect(result.current.settings).toEqual(all);
    }
    expect(result.current.busy).toBe(false);
  });

  it("lets go of a change that was not taken, and says why until the next one", async () => {
    let refusal: string | undefined = "This computer does not have that setting.";
    const { result, saves, change } = onThisComputer(() => refusal);
    change({ requestTries: 7 });
    await act(async () => saves[0]?.answer(false));
    expect(result.current).toMatchObject({ settings: BEFORE, busy: false });
    expect(result.current.refusal).toEqual({
      message: "This change was not saved. This computer does not have that setting.",
    });

    // Nothing was wrong with the change itself, so it may be made again.
    refusal = undefined;
    change({ requestTries: 7 });
    expect(result.current.refusal).toBeUndefined();
    await act(async () => saves[1]?.answer(false));
    expect(result.current.refusal).toEqual({
      message: "This change was not saved. Make it again to save it.",
    });

    change({ requestTries: 7 });
    await act(async () => saves[2]?.answer(true));
    expect(result.current.refusal).toBeUndefined();
  });
});
