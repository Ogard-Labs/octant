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

it("preserves file bytes in object URLs and request bodies", async () => {
  // Vitest bridges jsdom files to Node's Blob for both APIs.
  const bytes = new Uint8Array([0, 127, 128, 255]);
  const file = new File([bytes], "attachment.bin", { type: "application/octet-stream" });
  const url = URL.createObjectURL(file);
  try {
    const response = await fetch(url);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
    const request = new Request("https://example.invalid/", { method: "POST", body: file });
    expect(new Uint8Array(await request.arrayBuffer())).toEqual(bytes);
  } finally {
    URL.revokeObjectURL(url);
  }
});
