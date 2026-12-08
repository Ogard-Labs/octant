import {
  MAX_BROWSER_FIND_TEXT,
  type BrowserSurfaceFindEvent,
  type BrowserSurfaceFindRequest,
} from "@octant/contracts/desktop-bridge";
import { forwardRef, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { ChevronDown, ChevronUp, X } from "../ui/icons";

export interface BrowserFindRowProps {
  readonly contextId: string;
  readonly threadId: string;
  readonly find: (request: {
    readonly contextId: string;
    readonly threadId: string;
    readonly find: BrowserSurfaceFindRequest;
  }) => Promise<void>;
  readonly subscribe: (listener: (event: BrowserSurfaceFindEvent) => void) => () => void;
  /**
   * Changes when another tab comes to the front. The host ends the search
   * then and says so; the key also covers a tab that had none to end.
   */
  readonly pageKey: string;
  /** Whether focus is inside the row, so a row that closes itself can hand it on. */
  readonly onFocusWithin?: (focused: boolean) => void;
  readonly onClose: () => void;
}

type Matches = { readonly active: number; readonly total: number };

/**
 * The Browser's find row, between the toolbar and the native page. The text
 * and counts are the person's own: they go only to the window's host over its
 * own bridge, never to the server or an agent.
 */
export const BrowserFindRow = forwardRef<HTMLInputElement, BrowserFindRowProps>(
  function BrowserFindRow(props, ref) {
    const { contextId, threadId, find, subscribe, pageKey } = props;
    const [query, setQuery] = useState("");
    const [matches, setMatches] = useState<Matches>();
    // Whether the page in front has a search of this text to step through; a
    // step without one starts the search again.
    const searched = useRef(false);

    useEffect(
      () =>
        subscribe((event) => {
          if (event.contextId !== contextId) return;
          // The host ended the search (a navigation, even a reload at the same
          // address): the next step starts it again. The text stays.
          if (event.kind === "ended") {
            searched.current = false;
            setMatches(undefined);
          } else if (event.kind === "matches") {
            setMatches({ active: event.active, total: event.total });
          }
        }),
      [contextId, subscribe],
    );

    useEffect(() => {
      searched.current = false;
      setMatches(undefined);
    }, [pageKey]);

    // Closing the row, or the page going away under it, ends the search.
    useEffect(
      () => () => {
        void find({ contextId, threadId, find: { kind: "stop" } }).catch(() => undefined);
      },
      [contextId, find, threadId],
    );

    function send(request: BrowserSurfaceFindRequest): void {
      void find({ contextId, threadId, find: request }).catch(() => undefined);
    }

    function search(text: string): void {
      setQuery(text);
      setMatches(undefined);
      searched.current = text !== "";
      send(text === "" ? { kind: "stop" } : { kind: "search", text, forward: true, next: false });
    }

    function step(forward: boolean): void {
      if (query === "") return;
      const next = searched.current;
      searched.current = true;
      send({ kind: "search", text: query, forward, next });
    }

    function onKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
      if (event.key === "Enter") {
        event.preventDefault();
        step(!event.shiftKey);
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        props.onClose();
      }
    }

    const status =
      query === "" || matches === undefined
        ? ""
        : matches.total === 0
          ? "No matches"
          : `${matches.active} of ${matches.total}`;
    const cannotStep = query === "" || matches?.total === 0;
    return (
      <div
        aria-label="Find on page"
        className="browser-find"
        onBlur={() => props.onFocusWithin?.(false)}
        onFocus={() => props.onFocusWithin?.(true)}
        role="search"
      >
        <OctantInput
          aria-label="Find on page"
          autoComplete="off"
          className="browser-find__field"
          maxLength={MAX_BROWSER_FIND_TEXT}
          onChange={(event) => search(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Find on page"
          ref={ref}
          spellCheck={false}
          value={query}
        />
        <span aria-live="polite" className="browser-find__status">
          {status}
        </span>
        <OctantButton
          aria-label="Previous match"
          disabled={cannotStep}
          onClick={() => step(false)}
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          <ChevronUp size={16} />
        </OctantButton>
        <OctantButton
          aria-label="Next match"
          disabled={cannotStep}
          onClick={() => step(true)}
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          <ChevronDown size={16} />
        </OctantButton>
        <OctantButton
          aria-label="Close find"
          onClick={props.onClose}
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          <X size={16} />
        </OctantButton>
      </div>
    );
  },
);
