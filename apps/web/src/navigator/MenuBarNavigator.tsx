import { lazy, Suspense, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { mirrorWindowStyles } from "../shell/mirrorWindowStyles";
import type { NavigatorPanelProps } from "./NavigatorPanel";

const NavigatorPanel = lazy(() =>
  import("./NavigatorPanel").then((module) => ({ default: module.NavigatorPanel })),
);

/** A blank child of this workspace. No host address, message or capability travels in its URL. */
export function useNavigatorWindow() {
  const [panel, setPanel] = useState<Window>();
  const [mount, setMount] = useState<HTMLDivElement>();
  function open(): boolean {
    if (panel && !panel.closed) {
      panel.focus();
      return true;
    }
    try {
      const child = window.open("", "octant-navigator-quick-chat", "popup=yes");
      if (!child) return false;
      setMount((current) => current ?? document.createElement("div"));
      setPanel(child);
      return true;
    } catch {
      return false;
    }
  }
  useLayoutEffect(() => {
    if (!panel || !mount) return;
    if (panel.closed) {
      setPanel(undefined);
      return;
    }
    const page = panel.document;
    const close = () => setPanel(undefined);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) close();
    };
    panel.addEventListener("pagehide", close);
    page.addEventListener("keydown", escape);
    const stop = mirrorWindowStyles(document, page, "Navigator");
    page.body.append(mount);
    mount.querySelector("textarea")?.focus();
    return () => {
      stop();
      // The controller can still be awaiting a send acknowledgement or a
      // streamed reply. Keep it on the same mount when the panel goes away.
      document.adoptNode(mount);
      panel.removeEventListener("pagehide", close);
      page.removeEventListener("keydown", escape);
      if (!panel.closed) panel.close();
    };
  }, [panel, mount]);
  return { panel, mount, open, close: () => setPanel(undefined) };
}

/** Keep the quick draft in the workspace, including when the panel loses focus.
 * Its independent composer must never replace the full conversation's draft. */
export function MenuBarNavigator(
  props: Pick<
    NavigatorPanelProps,
    "controller" | "conversation" | "onOpenSettings" | "onActivity"
  > & {
    readonly window: ReturnType<typeof useNavigatorWindow>;
    readonly asks: number;
    readonly onExpand: () => void;
  },
) {
  const [draft, setDraft] = useState("");
  const { mount, close } = props.window;
  if (!mount) return null;
  return createPortal(
    <Suspense fallback={<p role="status">Opening Navigator…</p>}>
      <NavigatorPanel
        controller={props.controller}
        {...(props.conversation ? { conversation: props.conversation } : {})}
        {...(props.onActivity ? { onActivity: props.onActivity } : {})}
        onClose={close}
        onOpenSettings={props.onOpenSettings}
        quickChat={{ draft, onDraft: setDraft, asks: props.asks, onExpand: props.onExpand }}
      />
    </Suspense>,
    mount,
  );
}
