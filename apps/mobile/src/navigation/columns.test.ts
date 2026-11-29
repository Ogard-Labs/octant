import { describe, expect, it } from "vitest";
import {
  columnsChange,
  inspectorColumnWidth,
  listColumnWidth,
  showsColumns,
  showsInspectorColumn,
  usesNativeSplitView,
} from "./columns";

describe("list, thread, and inspector columns", () => {
  it("shows columns on an iPad and iPhone Duo's inner screen, and one column on a phone", () => {
    expect(showsColumns(393)).toBe(false);
    // iPhone Duo's cover screen, and its inner screen held either way.
    expect(showsColumns(466)).toBe(false);
    expect(showsColumns(669)).toBe(true);
    expect(showsColumns(951)).toBe(true);
    expect(listColumnWidth(951)).toBe(361);
    expect(listColumnWidth(669)).toBe(300);
  });

  it("shows an inspector column where width permits and keeps sheets on narrower windows", () => {
    expect(showsInspectorColumn(768)).toBe(false);
    expect(showsInspectorColumn(980)).toBe(true);
    expect(showsInspectorColumn(1366)).toBe(true);
    expect(inspectorColumnWidth(1024)).toBe(307);
    expect(inspectorColumnWidth(1366)).toBe(380);
  });

  it("uses native UISplitViewController on iOS 26+ wide windows and falls back below iOS 26 and on Android", () => {
    expect(usesNativeSplitView({ os: "ios", version: "26.1" }, 1024)).toBe(true);
    expect(usesNativeSplitView({ os: "ios", version: "27.0" }, 768)).toBe(true);
    expect(usesNativeSplitView({ os: "ios", version: "26.1" }, 393)).toBe(false);
    expect(usesNativeSplitView({ os: "ios", version: "18.5" }, 1024)).toBe(false);
    expect(usesNativeSplitView({ os: "android", version: 35 }, 1024)).toBe(false);
    expect(usesNativeSplitView({ os: "web", version: "" }, 1280)).toBe(false);
  });

  it("puts the open thread and focused turn on the stack when a foldable is folded", () => {
    expect(
      columnsChange({
        columns: false,
        openInColumn: "row-1",
        openFocusTurnId: "turn-9",
        pushed: [],
      }),
    ).toEqual({
      kind: "push-thread",
      row: "row-1",
      focusTurnId: "turn-9",
      keptOnTop: 0,
    });
    expect(columnsChange({ columns: false, openInColumn: undefined, pushed: [] })).toEqual({
      kind: "none",
    });
  });

  it("takes a thread and its focused search hit into the column when unfolded", () => {
    expect(
      columnsChange({
        columns: true,
        openInColumn: undefined,
        pushed: [{ name: "thread", row: "row-2", focusTurnId: "turn-4" }],
      }),
    ).toEqual({ kind: "take-thread", row: "row-2", focusTurnId: "turn-4", keptOnTop: 0 });
  });

  it("keeps a pull request opened from the thread column on top when a foldable is folded", () => {
    expect(
      columnsChange({
        columns: false,
        openInColumn: "row-5",
        pushed: [{ name: "pullRequest" }],
      }),
    ).toEqual({ kind: "push-thread", row: "row-5", keptOnTop: 1 });
  });

  it("takes the thread under a pull request back into the column and keeps the pull request on top when unfolded", () => {
    expect(
      columnsChange({
        columns: true,
        openInColumn: undefined,
        pushed: [{ name: "thread", row: "row-5" }, { name: "pullRequest" }],
      }),
    ).toEqual({ kind: "take-thread", row: "row-5", keptOnTop: 1 });
  });

  it("leaves a deeper path the person took on the stack", () => {
    expect(
      columnsChange({
        columns: true,
        openInColumn: undefined,
        pushed: [{ name: "settings" }, { name: "thread", row: "row-3" }],
      }),
    ).toEqual({ kind: "none" });
  });
});
