import { useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { scrollFadeInlineRef } from "../ui/scrollFade";

/** Where the person goes once a cell is written. */
export type SheetStep = "down" | "left" | "right" | "stay";

const TEXT_LIMIT = 65_536;

/** A field that loses focus with the whole window is still being typed in. */
function stillTyping(field: HTMLElement) {
  return field.ownerDocument.activeElement === field;
}

/**
 * The open cell: a field over its cell, so no column or row moves while a
 * person types. The draft lives here, and typing never draws the grid again.
 */
export function SheetCellField(props: {
  readonly address: string;
  readonly start: string;
  /** Selects the start text, so that what is typed takes its place. */
  readonly replace: boolean;
  /** What is typed so far, for a grid that has to close the cell itself. */
  readonly draft: RefObject<string>;
  readonly onWrite: (value: string, step?: SheetStep) => void;
  readonly onCancel: () => void;
}) {
  const [value, setValue] = useState(props.start);
  const field = useRef<HTMLInputElement>(null);
  const { replace } = props;
  useLayoutEffect(() => {
    // The grid brings the cell into view itself, clear of the letters and numbers.
    field.current?.focus({ preventScroll: true });
    field.current?.setSelectionRange(replace ? 0 : TEXT_LIMIT, TEXT_LIMIT);
  }, [replace]);
  return (
    <OctantInput
      aria-label={`Edit cell ${props.address}`}
      autoComplete="off"
      className="preview-table__field"
      maxLength={TEXT_LIMIT}
      onBlur={(event) => {
        if (!stillTyping(event.currentTarget)) props.onWrite(value);
      }}
      onChange={(event) => {
        props.draft.current = event.currentTarget.value;
        setValue(event.currentTarget.value);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") props.onWrite(value, "down");
        else if (event.key === "Tab") props.onWrite(value, event.shiftKey ? "left" : "right");
        else if (event.key === "Escape") {
          // A panel shown as a sheet would close on the same key.
          event.stopPropagation();
          props.onCancel();
        } else return;
        event.preventDefault();
      }}
      ref={field}
      spellCheck={false}
      unstyled
      value={value}
    />
  );
}

/** The bar over an editable range: the active cell's text in a field, and what it was. */
export function SheetFormulaBar(props: {
  readonly address: string;
  readonly activeAddress: string;
  /** The cell's text as it may be shown: with names hidden, not what it holds. */
  readonly value: string;
  readonly held: boolean;
  readonly was: string | undefined;
  /** Writes the active cell, and answers whether it was taken. */
  readonly onWrite: (value: string) => boolean;
  readonly onLeave: (step: SheetStep) => void;
}) {
  const { address, activeAddress, value, held, was } = props;
  return (
    <div
      aria-label="Formula bar"
      className="preview-workbook__formula preview-workbook__formula--field"
      role="group"
    >
      <span className="preview-workbook__address">{address}</span>
      {address !== activeAddress && <span>{activeAddress}</span>}
      <BarField key={activeAddress} {...props} held={held} value={value} />
      {was !== undefined && (
        <span className="preview-workbook__was" title={was}>
          {was}
        </span>
      )}
    </div>
  );
}

function BarField(props: Parameters<typeof SheetFormulaBar>[0]) {
  const { held, value, onWrite } = props;
  // Undefined at rest, so an undo or a paste shows here at once.
  const [draft, setDraft] = useState<string>();
  useLayoutEffect(() => {
    // A save, or names being hidden, can hold the table under a person who is typing.
    if (!held || draft === undefined) return;
    onWrite(draft);
    setDraft(undefined);
  }, [held, draft, onWrite]);
  function write() {
    if (draft === undefined) return true;
    if (!onWrite(draft)) return false;
    setDraft(undefined);
    return true;
  }
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      setDraft(undefined);
      props.onLeave("stay");
    } else if (event.key === "Enter" || (event.key === "Tab" && !event.shiftKey)) {
      if (write()) props.onLeave(event.key === "Enter" ? "down" : "stay");
    } else return;
    event.preventDefault();
  }
  return (
    <div className="preview-workbook__entry">
      <div className="preview-workbook__entry-over">
        <OctantTextarea
          aria-label={`Cell ${props.activeAddress} contents`}
          autoComplete="off"
          className="preview-workbook__field scroll-fade scroll-fade--inline"
          maxLength={TEXT_LIMIT}
          onBlur={(event) => {
            if (stillTyping(event.currentTarget)) return;
            write();
            // Back to one line, which starts where the text does.
            event.currentTarget.scrollTo?.(0, 0);
          }}
          onChange={held ? undefined : (event) => setDraft(event.currentTarget.value)}
          onKeyDown={held ? undefined : onKeyDown}
          placeholder="Empty cell"
          readOnly={held}
          ref={scrollFadeInlineRef}
          rows={1}
          spellCheck={false}
          value={held ? value : (draft ?? value)}
        />
      </div>
    </div>
  );
}
