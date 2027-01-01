import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  columnsChange,
  controlsColumn,
  inspectorColumnWidth,
  listColumnWidth,
  sidebarLayout,
  showsColumns,
  showsInspectorColumn,
  sidebarOverlaysStage,
  STAGE_LABEL_TEXT_SCALE,
  workbenchTopInset,
} from "./columns";

const appSource = join(dirname(fileURLToPath(import.meta.url)), "..");
/** What the trailing controls take from the stage on an iPad. */
const controls = controlsColumn({ top: 24, left: 0, right: 0 }).width;

describe("list, thread, and inspector columns", () => {
  it("shows columns on an iPad and iPhone Duo's inner screen, and one column on a phone", () => {
    expect(showsColumns(393)).toBe(false);
    // iPhone Duo's cover screen, and its inner screen held either way.
    expect(showsColumns(466)).toBe(false);
    expect(showsColumns(669)).toBe(true);
    expect(showsColumns(951)).toBe(true);
  });

  it("leaves room for a reply while keeping the sidebar wide enough for its filters", () => {
    expect(listColumnWidth(669)).toBe(300);
    expect(listColumnWidth(951)).toBe(304);
    expect(listColumnWidth(1366)).toBe(380);
  });

  it("aligns unfolded iPhone Duo top chrome with the native header baseline while keeping iPad and short landscape intact", () => {
    // Unfolded iPhone Duo landscape (951x669) reports insets.top = 0 while native bars sit at a 48pt centerline.
    expect(workbenchTopInset({ insetsTop: 0, height: 669, isIos: true })).toBe(16);
    // iPad already reports 24pt top safe area.
    expect(workbenchTopInset({ insetsTop: 24, height: 744, isIos: true })).toBe(24);
    // Short landscape phones keep tight vertical headroom.
    expect(workbenchTopInset({ insetsTop: 0, height: 393, isIos: true })).toBe(0);
    // Android keeps its own safe area.
    expect(workbenchTopInset({ insetsTop: 0, height: 669, isIos: false })).toBe(0);
  });

  it("starts every column under the demo's label, and lower as its words grow", () => {
    const under = (insetsTop: number, labelTextScale: number | undefined) =>
      workbenchTopInset({ insetsTop, height: 669, isIos: true, labelTextScale });
    for (const insetsTop of [0, 24, 82]) {
      expect(under(insetsTop, 1)).toBeGreaterThan(under(insetsTop, undefined));
      expect(under(insetsTop, STAGE_LABEL_TEXT_SCALE)).toBeGreaterThan(under(insetsTop, 1));
      // The label stops growing before the rest of the text does.
      expect(under(insetsTop, 3)).toBe(under(insetsTop, STAGE_LABEL_TEXT_SCALE));
    }
  });

  it("puts the controls in iPhone Duo's side strip, on the clock's own centre line", () => {
    const duo = controlsColumn({ top: 0, left: 0, right: 84 });
    // The strip is theirs, so the stage keeps the 72 points a second column took.
    expect(duo).toEqual({ inStrip: true, width: 84, paddingRight: 12, overStage: 0 });
    // The system's own bars stand 48 points in from the edge.
    expect(duo.paddingRight + (duo.width - duo.paddingRight) / 2).toBe(48);
  });

  it("keeps a column for the controls wherever the system has no strip for them", () => {
    // An iPad, iPhone Duo's inner screen upright, a phone on its side, an Android phone on its side.
    for (const insets of [
      { top: 24, left: 0, right: 0 },
      { top: 82, left: 0, right: 0 },
      { top: 0, left: 62, right: 62 },
      { top: 24, left: 0, right: 48 },
    ]) {
      const beside = controlsColumn(insets);
      expect(beside).toMatchObject({ inStrip: false, paddingRight: insets.right });
      // Their own margin lies over the stage's empty gutter, so nothing is cut
      // off and the text has as much room on this side as on the other.
      expect(beside.width + beside.overStage).toBe(72 + insets.right);
      expect(beside.overStage).toBeGreaterThan(0);
      // The inspector fills its column to the edge and has no gutter to share.
      expect(controlsColumn(insets, true)).toMatchObject({
        width: 72 + insets.right,
        overStage: 0,
      });
    }
  });

  it("fits a remembered width around the rail, cutout and inspector without taking room from a reply", () => {
    expect(sidebarLayout(951, 72, 470)).toMatchObject({ width: 470, overlays: false });
    expect(sidebarLayout(744, 72, 470)).toMatchObject({ width: 312, overlays: false });
    expect(sidebarLayout(951, 72 + 59, 470).width).toBe(460);
    expect(sidebarLayout(1180, 72 + inspectorColumnWidth(1180), 470).width).toBe(394);
    expect(sidebarLayout(951, 72, 0).width).toBe(300);
    expect(sidebarLayout(951, 72, NaN).width).toBe(304);
    expect(sidebarLayout(1366, 72, 9999).width).toBe(480);
  });

  it("takes the inspector's room from the list before the conversation", () => {
    // An iPad mini, an 11-inch iPad and a 13-inch iPad on their sides.
    for (const width of [1133, 1210, 1366]) {
      const inspector = inspectorColumnWidth(width);
      const taken = controlsColumn({ top: 24, left: 0, right: 0 }, true).width + inspector;
      const list = sidebarLayout(width, taken);
      const stage = width - taken - list.width;
      expect(list.overlays).toBe(false);
      expect(list.width).toBeLessThan(sidebarLayout(width, controls).width);
      expect(stage).toBeGreaterThan(list.width);
      expect(stage).toBeGreaterThan(inspector);
      // A width the person chose is theirs, up to what the stage needs.
      expect(sidebarLayout(width, taken, 350).width).toBe(350);
    }
  });

  it("leaves a tappable strip to dismiss an overlay on either small Duo layout", () => {
    for (const width of [640, 669]) {
      const sidebar = sidebarLayout(width, 72 + 59, 480);
      expect(sidebar.overlays).toBe(true);
      expect(width - 72 - 59 - sidebar.width).toBeGreaterThanOrEqual(48);
    }
  });

  it("keeps the list beside the stage wherever a phone's width is left for the stage", () => {
    // An iPad mini upright, a large phone on its side, iPhone Duo's inner screen on its side.
    expect(sidebarOverlaysStage(744, controls)).toBe(false);
    expect(sidebarOverlaysStage(844, controls)).toBe(false);
    expect(sidebarOverlaysStage(951, controls)).toBe(false);
    // iPhone Duo's inner screen upright and the narrowest window with columns.
    expect(sidebarOverlaysStage(669, controls)).toBe(true);
    expect(sidebarOverlaysStage(640, controls)).toBe(true);
    // An 11-inch iPad upright with the inspector open beside the thread.
    expect(sidebarOverlaysStage(834, controls + inspectorColumnWidth(834))).toBe(true);
  });

  it("shows an inspector column where width permits and keeps sheets on narrower windows", () => {
    expect(showsInspectorColumn(768)).toBe(false);
    expect(showsInspectorColumn(980)).toBe(true);
    expect(showsInspectorColumn(1366)).toBe(true);
    expect(inspectorColumnWidth(1024)).toBe(307);
    expect(inspectorColumnWidth(1366)).toBe(380);
  });

  it("never uses the experimental native split, whose native side the app does not build", () => {
    // The experimental native components are compiled only when the pods are
    // installed with RNS_GAMMA_ENABLED=1; without it they are empty stubs, and
    // the native split threw as an iPad opened Threads or Inbox, taking the
    // whole app down (iPad mini Simulator, iOS 27.2, 2026-11-29).
    const sources = readdirSync(appSource, { recursive: true, encoding: "utf8" }).filter(
      (file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file),
    );
    const importers = sources.filter((file) =>
      readFileSync(join(appSource, file), "utf8").includes("react-native-screens/experimental"),
    );
    expect(sources.length).toBeGreaterThan(0);
    expect(importers).toEqual([]);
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
