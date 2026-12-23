import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { matchKeybinding, resolveKeybindings, type OctantKeybindings } from "@octant/domain";
import { isApplePlatform } from "../platform";
import { useKeybindings } from "../keybindings/useKeybindings";
import { LazyPartBoundary } from "../shell/windowNotice";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { useNeedsYou, useOctantCommands } from "./CommandRegistry";

const loadDialog = () => import("./CommandPaletteDialog");
const CommandPaletteDialog = lazy(async () => ({
  default: (await loadDialog()).CommandPaletteDialog,
}));

/** How long after the window can offer commands their palette is fetched. */
const LOAD_AFTER_MS = 1_500;

/**
 * Report whether a keyboard event is the palette chord.
 *
 * The chord is whatever the user has bound `command-palette` to, defaulting to
 * `Cmd+K` on Apple hardware and `Ctrl+K` elsewhere. On macOS — the shipping
 * target — `Ctrl+K` is Cocoa's "delete to end of line" in every text field, and
 * the handler that asks this question cancels the event, so `Mod` never stands
 * for Control there.
 */
export function isCommandPaletteEvent(
  event: globalThis.KeyboardEvent,
  keybindings: OctantKeybindings = resolveKeybindings({}, isApplePlatform()),
): boolean {
  return matchKeybinding(keybindings, event, isApplePlatform()) === "command-palette";
}

/**
 * The global command palette (`Cmd/Ctrl+K`): its chord and whether it is open.
 *
 * The list and its search load once the window has come to rest, so the launch
 * does not carry them and the chord still opens at once. When the
 * host can list what is waiting on the person, that list is read again each
 * time the palette opens.
 */
export function CommandPalette() {
  const available = useOctantCommands().some((command) => command.action.kind === "run");
  const needsYou = useNeedsYou();
  const refreshNeedsYou = useRef(needsYou?.refresh);
  refreshNeedsYou.current = needsYou?.refresh;
  const { keybindings } = useKeybindings();
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  // What was typed since the chord, until the list's field has the keyboard and
  // takes it as its first search. Undefined when nothing is being held.
  const typedAhead = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!available) return;
    // A failed fetch is said when the person asks for the palette.
    const timer = window.setTimeout(() => void loadDialog().catch(() => undefined), LOAD_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [available]);

  useEffect(() => {
    if (!available) return;
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      if (event.defaultPrevented || event.isComposing) return;
      if (!isCommandPaletteEvent(event, keybindings)) return;
      event.preventDefault();
      if (open) {
        setOpen(false);
        return;
      }
      restoreFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      typedAhead.current = "";
      setOpen(true);
      refreshNeedsYou.current?.();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [available, keybindings, open]);

  // Until the list has loaded the field behind still has the keyboard. A search
  // typed at once must not land in a draft, nor its Enter send one.
  useEffect(() => {
    if (!open) return;
    function hold(event: globalThis.KeyboardEvent): void {
      if (typedAhead.current === undefined || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") setOpen(false);
      else if (event.key.length === 1) typedAhead.current += event.key;
    }
    window.addEventListener("keydown", hold, true);
    return () => {
      typedAhead.current = undefined;
      window.removeEventListener("keydown", hold, true);
    };
  }, [open]);

  return (
    <OctantDialogPresence>
      {open ? (
        // Closed, it stops holding the keys: the field behind takes them again.
        <LazyPartBoundary onFailed={() => setOpen(false)} what="the command palette">
          <Suspense fallback={null}>
            <CommandPaletteDialog
              onClose={() => setOpen(false)}
              restoreFocus={restoreFocusRef}
              takeTypedAhead={() => {
                const typed = typedAhead.current ?? "";
                typedAhead.current = undefined;
                return typed;
              }}
            />
          </Suspense>
        </LazyPartBoundary>
      ) : null}
    </OctantDialogPresence>
  );
}
