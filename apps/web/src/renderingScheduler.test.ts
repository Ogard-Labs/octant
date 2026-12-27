import { expect, it, vi } from "vitest";

it("delivers frames after a focused control unmounts under a fake clock", async () => {
  // An outstanding real frame from setup could mask a lost focus update.
  await new Promise<number>(requestAnimationFrame);
  vi.useFakeTimers();
  const control = document.createElement("input");
  try {
    document.body.append(control);
    control.focus();
    expect(document.activeElement).toBe(control);
    control.hidden = true;
  } finally {
    control.remove();
    vi.useRealTimers();
  }

  // Menus opened by the next test need a working document scheduler.
  await new Promise<number>(requestAnimationFrame);
  expect(document.activeElement).toBe(document.body);
});
