import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from "react";
import { rememberSavedRow } from "./settingsText";

/** How long the Saved mark stays after a setting change resolves. */
export const SETTINGS_SAVED_MS = 2000;

export type SettingsWriteResult = Promise<boolean> | boolean | void;

/** The row the event happened in; a menu drawn outside its row has none of its own. */
function rowOf(event: SyntheticEvent): HTMLElement | undefined {
  const { target } = event;
  if (!(target instanceof Element)) return undefined;
  const row = target.closest("[data-setting-id]");
  return row instanceof HTMLElement ? row : undefined;
}

/**
 * The state behind the Saved mark: a small tick at the end of the row that
 * changed, where the person is looking, and the word for a screen reader. A
 * change with no row of its own (Reset theme) shows the word in the top rail
 * instead. A write that the host refused (`false`) says nothing; anything else,
 * including the `void` a synchronous handler returns, is read as accepted.
 *
 * `acknowledge` hands the result back untouched when it is not a promise, so a
 * caller that reads a synchronous answer still gets one. `rowEvents` go on the
 * page: they remember the row last touched, and a field that saves as it loses
 * focus names its own row before it commits.
 */
export function useSettingsSaved(): {
  readonly saved: boolean;
  /** Whether a row carries the mark, so the top rail only speaks it. */
  readonly markedRow: boolean;
  readonly acknowledge: <Result extends SettingsWriteResult>(result: Result) => Result;
  readonly rowEvents: {
    readonly onClickCapture: (event: SyntheticEvent) => void;
    readonly onChangeCapture: (event: SyntheticEvent) => void;
    readonly onBlurCapture: (event: SyntheticEvent) => void;
    readonly onKeyDownCapture: (event: SyntheticEvent) => void;
  };
} {
  const [saved, setSaved] = useState(false);
  const [markedRow, setMarkedRow] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const touched = useRef<HTMLElement | undefined>(undefined);
  const marked = useRef<HTMLElement | undefined>(undefined);
  const clear = useCallback(() => {
    clearTimeout(timer.current);
    marked.current?.removeAttribute("data-saved");
    marked.current = undefined;
  }, []);
  const flash = useCallback(
    (row: HTMLElement | undefined) => {
      clear();
      const shown = row?.isConnected === true ? row : undefined;
      shown?.setAttribute("data-saved", "true");
      if (shown !== undefined) rememberSavedRow(shown);
      marked.current = shown;
      setMarkedRow(shown !== undefined);
      setSaved(true);
      timer.current = setTimeout(() => {
        clear();
        setSaved(false);
      }, SETTINGS_SAVED_MS);
    },
    [clear],
  );
  useEffect(() => clear, [clear]);
  const acknowledge = useCallback(
    <Result extends SettingsWriteResult>(result: Result): Result => {
      // The row is read now: by the time the host answers, the person may be
      // in the next one.
      const row = touched.current;
      if (result instanceof Promise) {
        // The chained promise resolves to the same answer, so it stands in for
        // the one the caller passed.
        return result.then((accepted: boolean) => {
          if (accepted !== false) flash(row);
          return accepted;
        }) as Result;
      }
      if (result !== false) flash(row);
      return result;
    },
    [flash],
  );
  const [rowEvents] = useState(() => {
    const touch = (event: SyntheticEvent) => {
      const row = rowOf(event);
      if (row !== undefined) touched.current = row;
    };
    // A click outside every row (Reset theme, a dialog's own button) is not
    // the last row's change.
    const press = (event: SyntheticEvent) => {
      const row = rowOf(event);
      if (row !== undefined || event.currentTarget.contains(event.target as Node)) {
        touched.current = row;
      }
    };
    return {
      onClickCapture: press,
      onChangeCapture: touch,
      onBlurCapture: touch,
      onKeyDownCapture: touch,
    };
  });
  return { saved, markedRow, acknowledge, rowEvents };
}
