import type { CloudDocumentPassage } from "@octant/contracts/cloud-documents";
import {
  Fragment,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useFileDisplay } from "../privacy/displayMask";
import { OctantIconButton } from "../ui/base/OctantButton";
import { Pencil } from "../ui/icons";

/** What a person calls a passage: the paragraph it is, or the slide it stands on. */
export function passageName(passage: CloudDocumentPassage) {
  return passage.slide === undefined
    ? "Paragraph " + (passage.anchor ?? "")
    : "Slide " + String(passage.slide);
}

/**
 * The document's own text, one passage under another. A press on a passage opens
 * it, and its editor takes its place in the text. The whole text is what the
 * host read beside the selection: nothing is requested until a passage is opened.
 */
export function CloudDocumentText(props: {
  readonly passages: ReadonlyArray<CloudDocumentPassage>;
  /** The passage whose editor stands in its place. */
  readonly editing: string | undefined;
  /** The passage the host is opening. */
  readonly opening: string | undefined;
  /** Absent while the text can only be read, and while an edit is unfinished. */
  readonly onOpen: ((anchor: string) => void) | undefined;
  readonly children: ReactNode;
}) {
  const { passages, editing, opening, onOpen } = props;
  const display = useFileDisplay();
  const text = useRef<HTMLDivElement>(null);
  const [stop, setStop] = useState<string>();
  const anchors = passages.flatMap(({ anchor }) =>
    anchor === undefined || anchor === editing ? [] : [anchor],
  );
  // One Tab stop for the whole text: the arrows move between its passages.
  const tabStop = stop !== undefined && anchors.includes(stop) ? stop : anchors[0];

  const closed = useRef(editing);
  useLayoutEffect(() => {
    const before = closed.current;
    closed.current = editing;
    // An editor that closes hands the keyboard back to its passage.
    if (before === undefined || editing !== undefined) return;
    [...(text.current?.querySelectorAll<HTMLElement>("[data-anchor]") ?? [])]
      .find((button) => button.dataset.anchor === before)
      ?.focus({ preventScroll: true });
  }, [editing]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (!(event.target instanceof HTMLElement) || event.target.dataset.anchor === undefined) return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-anchor]")];
    const next = buttons[buttons.indexOf(event.target) + (event.key === "ArrowDown" ? 1 : -1)];
    if (next === undefined) return;
    event.preventDefault();
    next.focus();
  }

  const found = editing === undefined || passages.some(({ anchor }) => anchor === editing);
  return (
    <div
      aria-label="Document text"
      className="cloud-text"
      onKeyDown={onKeyDown}
      ref={text}
      role="group"
    >
      {found ? null : props.children}
      {passages.map((passage, index) => {
        const { anchor, slide, style } = passage;
        const key = anchor ?? "passage-" + String(index);
        const heading =
          slide !== undefined && slide !== passages[index - 1]?.slide ? (
            <h4 className="cloud-text__slide">Slide {slide}</h4>
          ) : null;
        if (anchor !== undefined && anchor === editing)
          return (
            <Fragment key={key}>
              {heading}
              {props.children}
            </Fragment>
          );
        const open =
          anchor === undefined || onOpen === undefined ? undefined : () => onOpen(anchor);
        return (
          <Fragment key={key}>
            {heading}
            <div
              aria-busy={anchor !== undefined && anchor === opening ? true : undefined}
              className="cloud-text__passage"
              data-opens={open === undefined ? undefined : ""}
              data-style={style}
              // A drag over the words selects them to copy, and is no press on the passage.
              onClick={() => {
                if (globalThis.getSelection?.()?.isCollapsed !== false) open?.();
              }}
            >
              <p>{display.lines(passage.text)}</p>
              {open === undefined ? null : (
                <OctantIconButton
                  data-anchor={anchor}
                  label={"Edit " + passageName(passage).toLowerCase()}
                  onClick={(event) => {
                    event.stopPropagation();
                    open();
                  }}
                  onFocus={() => setStop(anchor)}
                  size="icon-xs"
                  tabIndex={anchor === tabStop ? 0 : -1}
                  type="button"
                >
                  <Pencil size={16} aria-hidden="true" />
                </OctantIconButton>
              )}
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}
