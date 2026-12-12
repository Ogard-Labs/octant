import { afterEach, describe, expect, it, vi } from "vitest";
import { holdHandleMarksWhole } from "./headerMarkWhole";

function box(element: HTMLElement, left: number, width: number): void {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue(new DOMRect(left, 0, width, 20));
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the marks and chips after a pane header's title", () => {
  it("are each hidden whole when the squeezed handle would cut them, and shown again once they fit", () => {
    const resized: Array<() => void> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        readonly #changed: () => void;
        constructor(changed: () => void) {
          this.#changed = changed;
        }
        observe() {
          resized.push(this.#changed);
        }
        disconnect() {}
      },
    );
    const grip = document.createElement("span");
    grip.style.paddingRight = "8px";
    const mark = document.createElement("span");
    mark.className = "environment-mark";
    grip.append(mark);
    document.body.append(grip);
    // At 760 wide with the sidebar hidden the handle was 42px and its mark,
    // after the squeezed title, ran past the handle's end: a 4px sliver.
    box(grip, 0, 42);
    box(mark, 30, 20);
    // The status chip after it stood past the handle's end, a 1px sliver of
    // "Needs you" at the handle's edge (seen at 760 after the title shrank).
    const chip = document.createElement("span");
    chip.className = "octant-status-chip workspace-pane__status";
    grip.append(chip);
    box(chip, 41, 80);
    const release = holdHandleMarksWhole(grip);
    expect(mark).toHaveAttribute("data-handle-cut");
    expect(chip).toHaveAttribute("data-handle-cut");
    box(grip, 0, 100);
    for (const changed of resized) changed();
    expect(mark).not.toHaveAttribute("data-handle-cut");
    expect(chip).toHaveAttribute("data-handle-cut");
    box(grip, 0, 200);
    for (const changed of resized) changed();
    expect(chip).not.toHaveAttribute("data-handle-cut");
    release?.();
    grip.remove();
  });

  it("measures again when the mark mounts after the handle, or the title before it grows, and lets go of everything on detach", async () => {
    const observed: Array<{ readonly target: Element; readonly changed: () => void }> = [];
    let released = 0;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        readonly #changed: () => void;
        readonly #targets: Element[] = [];
        constructor(changed: () => void) {
          this.#changed = changed;
        }
        observe(target: Element) {
          this.#targets.push(target);
          observed.push({ target, changed: this.#changed });
        }
        unobserve(target: Element) {
          const at = observed.findIndex((entry) => entry.target === target);
          if (at >= 0) observed.splice(at, 1);
        }
        disconnect() {
          released += 1;
          for (const target of this.#targets) this.unobserve(target);
        }
      },
    );
    const grip = document.createElement("span");
    const title = document.createElement("span");
    grip.append(title);
    document.body.append(grip);
    box(grip, 0, 120);
    box(title, 0, 40);
    const release = holdHandleMarksWhole(grip);
    // The mark arrives after the handle, past its end; the handle keeps its box.
    const mark = document.createElement("span");
    mark.className = "environment-mark";
    box(mark, 110, 20);
    grip.append(mark);
    await Promise.resolve();
    expect(mark).toHaveAttribute("data-handle-cut");
    // The title before it shortens and the mark comes back into the handle.
    box(title, 0, 20);
    box(mark, 90, 20);
    for (const entry of observed.filter((each) => each.target === title)) entry.changed();
    expect(mark).not.toHaveAttribute("data-handle-cut");
    release?.();
    expect(released).toBeGreaterThan(0);
    expect(observed).toHaveLength(0);
    grip.remove();
  });

  it("leaves a handle with no mark alone", () => {
    const grip = document.createElement("span");
    document.body.append(grip);
    holdHandleMarksWhole(grip)?.();
    expect(grip.querySelector("[data-handle-cut]")).toBeNull();
    grip.remove();
  });
});
