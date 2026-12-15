import { threadSnoozeChoices } from "@octant/domain/thread-completion-policy";
import { useEffect, useRef, useState, type FocusEvent } from "react";
import { documentIsVisible } from "../polling/documentVisibility";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import { timestampFormatHour12 } from "../theme/timestampFormat";

const MINUTE_MS = 60_000;

export function useSnoozeChoices(onSnooze: (until: string) => void) {
  const hour12 = timestampFormatHour12(useTimestampFormat());
  const [now, setNow] = useState(() => new Date());
  const focused = useRef<{ id: string; element: HTMLElement } | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function refresh() {
      clearTimeout(timer);
      if (!documentIsVisible()) return;
      const current = new Date();
      // Evening can merge with a relative time. Next week can merge with
      // tomorrow. Move focus before React removes the focused option.
      const choice = focused.current;
      if (
        choice?.element === document.activeElement &&
        !threadSnoozeChoices(current).some((preset) => preset.id === choice.id)
      ) {
        const neighbor =
          choice.id === "evening"
            ? choice.element.nextElementSibling
            : choice.element.previousElementSibling;
        if (neighbor instanceof HTMLElement) neighbor.focus();
      }
      setNow(current);
      timer = setTimeout(refresh, MINUTE_MS - (current.getTime() % MINUTE_MS));
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  return threadSnoozeChoices(now, hour12).map((preset) => ({
    ...preset,
    onFocus: (event: FocusEvent<HTMLElement>) => {
      focused.current = { id: preset.id, element: event.currentTarget };
    },
    onClick: () => {
      // Even a current minute label can be almost a minute old at activation.
      const current = new Date();
      const choice = threadSnoozeChoices(current).find((entry) => entry.id === preset.id);
      if (choice !== undefined) onSnooze(choice.until);
      else setNow(current);
    },
  }));
}
