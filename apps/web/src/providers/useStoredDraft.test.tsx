import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useStoredDraft } from "./useStoredDraft";

/** One box over a number the computer keeps, with each save answered when the test says so. */
function box(stored?: number) {
  const answers: Array<PromiseWithResolvers<boolean>> = [];
  const onSave = vi.fn((_value: number | undefined) => {
    const answer = Promise.withResolvers<boolean>();
    answers.push(answer);
    return answer.promise;
  });
  const { result, rerender } = renderHook(
    (props: { readonly stored: number | undefined }) =>
      useStoredDraft({
        stored: props.stored,
        draftOf: (value: number | undefined) => (value === undefined ? "" : String(value)),
        onSave,
      }),
    { initialProps: { stored } },
  );
  return {
    now: () => result.current,
    onSave,
    type: (text: string) => act(() => result.current.type(text)),
    send: (value: number | undefined) => act(() => result.current.send(value)),
    /** The computer reports what it holds. */
    holds: (value: number | undefined) => rerender({ stored: value }),
    answer: (index: number, taken: boolean) => act(async () => answers[index]?.resolve(taken)),
  };
}

describe("text typed over a stored value", () => {
  it("follows the computer while nobody has typed, and keeps what has been typed", () => {
    const field = box(100);
    field.holds(200);
    expect(field.now()).toMatchObject({ draft: "200", saved: true });

    field.type("2500");
    field.holds(300);
    expect(field.now()).toMatchObject({ draft: "2500", saved: false });
  });

  it("sends a value once, and counts it saved when the computer holds it", async () => {
    const field = box();
    field.type("1,000");
    field.send(1000);
    expect(field.now()).toMatchObject({ draft: "1000", saved: false });
    field.send(1000);
    expect(field.onSave).toHaveBeenCalledExactlyOnceWith(1000);

    await field.answer(0, true);
    field.send(1000);
    field.holds(1000);
    field.send(1000);
    expect(field.onSave).toHaveBeenCalledOnce();
    expect(field.now()).toMatchObject({ draft: "1000", refused: false, saved: true });
  });

  it("keeps digits typed after a value was sent, whichever comes first, the answer or the value", async () => {
    const field = box();
    field.type("100");
    field.send(100);
    field.type("1005");
    field.holds(100);
    await field.answer(0, true);
    expect(field.now()).toMatchObject({ draft: "1005", saved: false });

    field.send(1005);
    expect(field.onSave).toHaveBeenLastCalledWith(1005);
    await field.answer(1, true);
    field.type("7");
    field.holds(1005);
    expect(field.now().draft).toBe("7");
  });

  it("keeps the stored value typed again over one that is on its way", async () => {
    const field = box(100);
    field.type("200");
    field.send(200);
    field.type("100");
    field.holds(200);
    await field.answer(0, true);
    expect(field.now().draft).toBe("100");
    field.send(100);
    expect(field.onSave).toHaveBeenLastCalledWith(100);
  });

  it("keeps a refused value, also where the computer reports another with the refusal", async () => {
    const field = box(100);
    field.type("200");
    field.send(200);
    field.holds(150);
    await field.answer(0, false);
    expect(field.now()).toMatchObject({ draft: "200", refused: true, saved: false });

    // The refusal is about that value: another one is not refused, and the same is sent again.
    field.type("20");
    expect(field.now().refused).toBe(false);
    field.type("200");
    expect(field.now().refused).toBe(true);
    field.send(200);
    expect(field.onSave).toHaveBeenCalledTimes(2);
    expect(field.now().refused).toBe(false);
  });

  it("sends nothing for the value the computer still holds after a refusal", async () => {
    const field = box(100);
    field.type("200");
    field.send(200);
    await field.answer(0, false);
    field.type("100");
    field.send(100);
    expect(field.onSave).toHaveBeenCalledOnce();
    expect(field.now()).toMatchObject({ draft: "100", refused: false, saved: true });
  });

  it("goes by the newest of two saves on their way", async () => {
    const field = box();
    field.type("1");
    field.send(1);
    field.type("12");
    field.send(12);
    await field.answer(0, false);
    // The newest is still on its way, so leaving the box does not send it again.
    field.send(12);
    expect(field.onSave).toHaveBeenCalledTimes(2);
    expect(field.now()).toMatchObject({ draft: "12", refused: false });
    await field.answer(1, true);
    field.holds(12);
    expect(field.now()).toMatchObject({ draft: "12", refused: false, saved: true });
  });

  it("counts a save that fails outright as refused", async () => {
    const field = box();
    field.onSave.mockRejectedValueOnce(new Error("unreachable"));
    field.type("5");
    await act(async () => field.now().send(5));
    expect(field.now()).toMatchObject({ draft: "5", refused: true });
  });
});
