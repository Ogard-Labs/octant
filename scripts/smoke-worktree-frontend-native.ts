import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import type { ToolResult, WindowElement, WindowInfo, WindowStateOutput } from "@trycua/cua-driver";
import { marker, type VisibleStage } from "./smoke-worktree-frontend-page";

type Sdk = typeof import("@trycua/cua-driver");
type View = {
  readonly window: WindowInfo;
  readonly state: WindowStateOutput;
  readonly text: string;
};
type Button = { readonly window: WindowInfo; readonly elementToken: string };
const title = "Octant Nightly — Worktree Preview: NightlyFixture";
const fresh = () => ({ signal: AbortSignal.timeout(5000) });

export function buttonToken(
  elements: readonly WindowElement[],
  label: string,
  native: boolean,
): string | undefined {
  const matches = elements.filter(
    (item) =>
      /^(AX)?button$/i.test(item.role) &&
      item.enabled !== false &&
      (!native || item.inWebContent !== true) &&
      (item.label === label || item.value === label),
  );
  return matches.length === 1 ? matches[0]?.elementToken : undefined;
}

// The affirmative action is available only in the application's own trust
// sheet, with the full disposable build path and Nightly endpoint visible.
export function trustMatches(text: string, dist: string): boolean {
  return (
    text.includes("Trust this worktree frontend?") &&
    text.split(/\s+/).includes(dist) &&
    text.includes("http://127.0.0.1:13774/") &&
    text.includes("Cancel")
  );
}

export async function connectNative() {
  // Reuse the desktop's pinned SDK. Its same-process driver has no daemon
  // discovery or launch, and this permission probe never requests a grant.
  const location = Bun.resolveSync(
    "@trycua/cua-driver",
    join(import.meta.dirname, "../apps/desktop"),
  );
  const sdk: Sdk = await import(location);
  const permissions = sdk.currentMacOsPermissionStatus();
  if (!permissions.accessibility || !permissions.screenRecording)
    throw Error("The smoke needs pre-existing Cua Accessibility and Screen Recording grants.");
  const driver = sdk.CuaDriver.create({ embedded: true, claudeCodeCompatibility: false });
  const deliveryMode = sdk.InputDeliveryMode.Background;
  function checked(result: ToolResult) {
    if (result.isError || result.action?.effect === sdk.ActionEffect.Refused)
      throw Error("Cua refused the requested action.");
  }

  function session(pid: number, signal: AbortSignal) {
    const address = (window: WindowInfo) => ({ pid, windowId: window.windowId });
    const target = (window: WindowInfo) => new sdk.ActionTarget.Window(address(window));
    async function windows() {
      signal.throwIfAborted();
      const list = await driver.listWindows({ pid, onScreenOnly: true }, fresh());
      return list.windows.filter(
        (window) => window.pid === pid && window.isOnScreen && !window.kind,
      );
    }
    async function view(window: WindowInfo): Promise<View> {
      const state = await driver.getWindowState(
        {
          ...address(window),
          includeScreenshot: false,
          includeAccessibilityTree: true,
          treeFormat: "both",
          maxElements: 1500,
          maxDepth: 60,
        },
        fresh(),
      );
      if (state.pid !== pid || state.windowId !== window.windowId)
        throw Error("Owned window changed.");
      const rows = [...(state.elements ?? []), ...(state.observations ?? [])];
      const text = [
        state.treeMarkdown,
        ...rows.map((row) => [row.label, row.value].join(" ")),
      ].join("\n");
      return { window, state, text };
    }
    // Retry observations only. A refused, timed-out or ambiguous action is
    // never replayed in a new sheet or window.
    async function observe<T>(
      label: string,
      read: () => Promise<T | undefined>,
      timeout = 20_000,
    ): Promise<T> {
      const until = Date.now() + timeout;
      do {
        signal.throwIfAborted();
        const result = await read();
        if (result !== undefined) return result;
        await pause(200, undefined, { signal });
      } while (Date.now() < until);
      throw Error("Did not observe " + label + " in the staged Nightly window.");
    }
    async function find<T>(query: (v: View) => T | undefined): Promise<T | undefined> {
      for (const window of await windows()) {
        // A sheet briefly outlives its native window during replacement.
        const current = await view(window).catch(() => undefined);
        if (!current) continue;
        if (current.text.includes("Nightly fixture failed:"))
          throw Error("The preview rejected its live shell or HTTP evidence.");
        const result = query(current);
        if (result !== undefined) return result;
      }
      return undefined;
    }
    const button = (v: View, label: string, native = true): Button | undefined => {
      const elementToken = buttonToken(v.state.elements ?? [], label, native);
      return elementToken ? { window: v.window, elementToken } : undefined;
    };
    async function click({ window, elementToken }: Button) {
      signal.throwIfAborted();
      const action = await driver.click(
        {
          target: target(window),
          position: new sdk.ClickPosition.Element({ elementToken }),
          deliveryMode,
        },
        fresh(),
      );
      if (action.effect === sdk.ActionEffect.Refused)
        throw Error("Cua refused the selected button.");
    }
    async function menu(window: WindowInfo, item: string, group = "View") {
      signal.throwIfAborted();
      checked(
        await driver.invokeMenu({ ...address(window), path: [group, item], deliveryMode }, fresh()),
      );
    }
    async function key(window: WindowInfo, name: string, modifiers: string[] = []) {
      signal.throwIfAborted();
      checked(await driver.pressKey({ target: target(window), key: name, modifiers }, fresh()));
    }
    const bundled = (v: View) =>
      !v.window.title.includes("Worktree Preview") &&
      !v.text.includes("Nightly fixture ") &&
      (v.state.elements ?? []).every((row) => !row.url?.startsWith("octant-worktree:"));
    async function bundle(contains: string) {
      return observe("bundled shell showing " + contains, () =>
        find((v) => (bundled(v) && v.text.includes(contains) ? v.window : undefined)),
      );
    }
    async function preview(stage: VisibleStage, pending = false) {
      return observe("rendered " + stage + " preview", () =>
        find((v) =>
          v.window.title === title + (pending ? " — New build ready" : "") &&
          v.text.includes(marker(stage))
            ? v.window
            : undefined,
        ),
      );
    }
    return {
      bundle,
      preview,
      async launch() {
        const ready = await observe("first-run shell", () =>
          find((v) => {
            if (!bundled(v)) return;
            const skip = button(v, "Skip setup", false);
            return skip
              ? { skip }
              : v.text.includes("Octant sidebar")
                ? { skip: undefined }
                : undefined;
          }),
        );
        if (ready.skip) await click(ready.skip);
        return bundle("Octant sidebar");
      },
      async choose(window: WindowInfo, root: string) {
        await menu(window, "Preview Worktree Frontend…");
        const picker = await observe("Choose Build", () =>
          find((v) =>
            v.text.includes("Choose Build") && v.text.includes("Cancel") ? v.window : undefined,
          ),
        );
        await key(picker, "g", ["cmd", "shift"]);
        const field = (item: WindowElement) =>
          item.inWebContent !== true &&
          item.isPassword !== true &&
          /^(AX)?TextField$/i.test(item.role);
        const go = await observe("Go to Folder", () =>
          find((v) =>
            /go to (the )?folder/i.test(v.text) && v.state.elements?.some(field)
              ? v.window
              : undefined,
          ),
        );
        await key(go, "a", ["cmd"]);
        checked(await driver.typeText({ target: target(go), text: root }, fresh()));
        await observe("the exact private fixture path", () =>
          find((v) =>
            v.window.windowId === go.windowId &&
            v.state.elements?.some((item) => field(item) && item.value?.replace(/\/$/, "") === root)
              ? true
              : undefined,
          ),
        );
        await key(go, "return");
        await click(
          await observe("the chosen folder", () =>
            find((v) =>
              v.text.includes("NightlyFixture") && !/go to (the )?folder/i.test(v.text)
                ? button(v, "Choose Build")
                : undefined,
            ),
          ),
        );
        await click(
          await observe("the matching trust dialog", () =>
            find((v) =>
              trustMatches(v.text, join(root, "apps/web/dist"))
                ? button(v, "Trust and Preview")
                : undefined,
            ),
          ),
        );
      },
      async reload(window: WindowInfo) {
        await menu(window, "Reload Worktree Frontend");
      },
      async restore(window: WindowInfo) {
        await menu(window, "Restore Bundled UI");
      },
      async cancelQuit(window: WindowInfo) {
        await menu(window, "Quit Octant Nightly", "Octant Nightly");
        await click(
          await observe("the disposable draft warning", () =>
            find((v) =>
              v.text.includes("Discard this window’s preview drafts?") &&
              v.text.includes("Discard Drafts")
                ? button(v, "Cancel")
                : undefined,
            ),
          ),
        );
      },
      async quitWhileOpening(window: WindowInfo) {
        await menu(window, "Reload Worktree Frontend");
        const blank = await preview("blank");
        await menu(blank, "Quit Octant Nightly", "Octant Nightly");
        await click(
          await observe("the disposable unready window's close question", () =>
            find((v) =>
              v.text.includes("Close this window without checking for unsaved edits?") &&
              v.text.includes("Cancel")
                ? button(v, "Close anyway")
                : undefined,
            ),
          ),
        );
      },
      async activate(stage: "second" | "hang" | "resumed") {
        await click(
          await observe("fixture action", () =>
            find((v) => (v.window.title === title ? button(v, marker(stage), false) : undefined)),
          ),
        );
      },
      async recoverHung() {
        await observe(
          "armed renderer stall",
          () =>
            find((v) =>
              v.window.title === title && v.text.includes(marker("hang") + " active")
                ? true
                : undefined,
            ),
          2_000,
        );
        await pause(2_200, undefined, { signal });
        // The unresponsive event can win before the native fallback appears.
        const current = (await windows()).find((window) => window.title === title);
        if (!current) return;
        await menu(current, "Restore Bundled UI");
        const action = await observe(
          "automatic restore or emergency confirmation",
          async () => {
            if (!(await windows()).some((window) => window.title === title)) return null;
            return find((v) =>
              v.text.includes("Restore the bundled UI without checking for unsaved work?") &&
              v.text.includes("Cancel")
                ? button(v, "Restore anyway")
                : undefined,
            );
          },
          12_000,
        );
        if (action) await click(action);
      },
      async quit() {
        const window = (await windows()).find((item) => item.bounds.width >= 900);
        if (!window) throw Error("No app window for Quit.");
        await menu(window, "Quit Octant Nightly", "Octant Nightly");
      },
    };
  }
  return { session, close: () => driver.shutdown() };
}
