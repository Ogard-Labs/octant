import "./code-search-dialog.css";
import { CodeWorkspaceReplace } from "./CodeWorkspaceReplace";
import { CODE_SEARCH_OPEN_EVENT } from "./codeSearchRequest";
import { createCheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import { createEditorDraftStore } from "../editor/editorDraftStore";
import { OctantButton } from "../ui/base/OctantButton";
import { createCodeFileListingClient, type CodeFileListingClient } from "@octant/client-runtime";
import type {
  CodeCheckoutId,
  CodeSearchMatch,
  CodeRelativePath,
  CodeSearchScope,
  ThreadId,
} from "@octant/contracts";
import { decodeCodeProjectFilePath } from "@octant/contracts";
import { Search } from "../ui/icons";
import { FileGlyph } from "./FileGlyph";
import { useEffect, useMemo, useRef, useState } from "react";
import { matchKeybinding, resolveKeybindings, type OctantKeybindings } from "@octant/domain";
import { isApplePlatform } from "../platform";
import { failureMessage } from "../lib/failureMessage";
import { useKeybindings } from "../keybindings/useKeybindings";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantEnterKey } from "../ui/base/OctantKbd";
import {
  OctantListbox,
  OctantListboxInput,
  OctantListboxOption,
  useOctantListbox,
} from "../ui/base/OctantListbox";

const RESULTS_ID = "code-search-results";

/** How long the box waits after a keystroke before asking the host to walk. */
const QUERY_SETTLE_MS = 180;

function optionId(index: number): string {
  return `code-search-option-${index}`;
}

/**
 * Report whether a keyboard event opens quick open by file name.
 *
 * The chord is whatever the user has bound `code-file-search` to, defaulting to
 * `Cmd+P` on Apple hardware and `Ctrl+P` elsewhere.
 */
export function isCodePathSearchEvent(
  event: globalThis.KeyboardEvent,
  keybindings: OctantKeybindings = resolveKeybindings({}, isApplePlatform()),
): boolean {
  return matchKeybinding(keybindings, event, isApplePlatform()) === "code-file-search";
}

/** Report whether a keyboard event opens search across file contents. */
export function isCodeContentSearchEvent(
  event: globalThis.KeyboardEvent,
  keybindings: OctantKeybindings = resolveKeybindings({}, isApplePlatform()),
): boolean {
  return matchKeybinding(keybindings, event, isApplePlatform()) === "code-content-search";
}

export interface CodeSearchDialogProps {
  readonly readOnly?: boolean;
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
  /** Injected in tests; otherwise built from the server URL and capability. */
  readonly client?: Pick<CodeFileListingClient, "search">;
  readonly serverUrl?: string | undefined;
  readonly windowCapability?: string | undefined;
  readonly onOpenFile: (relativePath: CodeRelativePath) => void;
}

/**
 * Quick open by file name (`Cmd/Ctrl+P`) and search across file contents
 * (`Cmd/Ctrl+Shift+F`) for the checkout bound to a checkout thread.
 *
 * Both chords open the same dialog in different scopes, because they are the
 * same question about the same repository and switching between them mid-query
 * should not mean reopening anything. The host owns the walk, its confinement,
 * and its bounds; the renderer never filters a second time, so what is listed
 * is exactly what the host was willing to report.
 *
 * A truncated answer is said in words rather than implied by a short list —
 * search is the surface most likely to be run against a monorepo, and a
 * silently partial answer there reads as "this repository has no match".
 */
export function CodeSearchDialog(props: CodeSearchDialogProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const { keybindings } = useKeybindings();
  const [scope, setScope] = useState<CodeSearchScope | undefined>(undefined);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [resultQuery, setResultQuery] = useState("");
  const [matches, setMatches] = useState<ReadonlyArray<CodeSearchMatch>>([]);
  const [truncated, setTruncated] = useState(false);
  const [searching, setSearching] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>();

  const client = useMemo(() => {
    if (props.client !== undefined) return props.client;
    if (props.serverUrl === undefined || props.windowCapability === undefined) return undefined;
    return createCodeFileListingClient({
      baseUrl: props.serverUrl,
      fetch: globalThis.fetch,
      windowCapability: props.windowCapability,
    });
  }, [props.client, props.serverUrl, props.windowCapability]);

  const files = useMemo(
    () =>
      props.serverUrl === undefined || props.windowCapability === undefined
        ? undefined
        : createCheckoutThreadClient({
            baseUrl: props.serverUrl,
            fetch: globalThis.fetch,
            windowCapability: props.windowCapability,
          }),
    [props.serverUrl, props.windowCapability],
  );
  const drafts = useMemo(
    () => createEditorDraftStore(props.serverUrl ?? "local"),
    [props.serverUrl],
  );
  const [composing, setComposing] = useState(false);
  useEffect(() => {
    function show(next: CodeSearchScope): void {
      if (scope === undefined) {
        restoreFocusRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setQuery("");
        setMatches([]);
        setTruncated(false);
        setErrorMessage(undefined);
      }
      setActiveIndex(0);
      setScope(next);
    }
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      if (event.defaultPrevented || event.isComposing) return;
      const next = isCodePathSearchEvent(event, keybindings)
        ? "path"
        : isCodeContentSearchEvent(event, keybindings)
          ? "content"
          : undefined;
      if (next === undefined) return;
      event.preventDefault();
      // The same chord again closes; the other chord switches scope and keeps
      // what the user has typed, because the text is the question either way.
      if (scope === next) {
        setScope(undefined);
        return;
      }
      show(next);
    }
    // The palette's entry opens the scope it names; it never closes.
    function onRequest(event: Event): void {
      if (!(event instanceof CustomEvent)) return;
      if (event.detail === "path" || event.detail === "content") show(event.detail);
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(CODE_SEARCH_OPEN_EVENT, onRequest);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(CODE_SEARCH_OPEN_EVENT, onRequest);
    };
  }, [keybindings, scope]);

  const trimmed = query.trim();
  const { threadId, checkoutId } = props;
  useEffect(() => {
    if (scope === undefined || client === undefined || trimmed === "" || composing) {
      setMatches([]);
      setTruncated(false);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    // Every keystroke would otherwise start a walk of the repository the next
    // keystroke makes obsolete.
    const timer = setTimeout(() => {
      setSearching(true);
      setErrorMessage(undefined);
      client
        .search({ threadId, checkoutId, scope, query: trimmed }, controller.signal)
        .then((result) => {
          if (controller.signal.aborted) return;
          if (result.status === "failed") {
            setMatches([]);
            setTruncated(false);
            setErrorMessage(result.failure.message);
            return;
          }
          setMatches(result.search.matches);
          setResultQuery(trimmed);
          setTruncated(result.search.truncated);
          setActiveIndex(0);
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setMatches([]);
          setTruncated(false);
          setErrorMessage(failureMessage(error, "File search is unavailable."));
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, QUERY_SETTLE_MS);

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [checkoutId, client, scope, threadId, trimmed, composing]);

  function close(): void {
    setScope(undefined);
  }

  function open(match: CodeSearchMatch | undefined): void {
    if (match === undefined) return;
    // A match in an extra folder opens by that folder's path joined to its own,
    // the way the editor names a file outside the checkout. A spelling the
    // file-path schema refuses stays listed and does not open.
    let path = match.path;
    if (match.folder !== undefined) {
      try {
        path = decodeCodeProjectFilePath(`${match.folder}/${match.path}`);
      } catch {
        return;
      }
    }
    setScope(undefined);
    props.onOpenFile(path);
  }

  const listbox = useOctantListbox({
    activeIndex,
    count: matches.length,
    onActivate: (index) => open(matches[index]),
    onActiveIndexChange: setActiveIndex,
  });
  const active = listbox.activeIndex;
  const statusMessage =
    errorMessage !== undefined
      ? errorMessage
      : trimmed === ""
        ? scope === "path"
          ? "Type part of a file name."
          : "Type text to find inside the repository's files."
        : searching
          ? "Searching…"
          : matches.length === 0
            ? truncated
              ? // Saying only "no match" here would be a claim about the whole
                // repository that the host never made.
                "No match yet. Octant stopped before searching the whole repository."
              : "No files match."
            : `${matches.length} match${matches.length === 1 ? "" : "es"}${
                truncated ? ", and Octant stopped before searching the whole repository." : ""
              }`;

  // With no rows to show, the one line stands where the first row would.
  const line = matches.length === 0 && !searching;
  const noMatch = line && trimmed !== "" && errorMessage === undefined;
  const clearQuery = () => {
    setQuery("");
    inputRef.current?.focus();
  };

  const label = scope === "path" ? "Go to file" : "Find in repository";
  return (
    <OctantDialogPresence>
      {scope === undefined ? null : (
        <OctantDialog
          className="command-palette code-search-dialog"
          initialFocus={inputRef}
          label={label}
          onClose={close}
          open
          popupId="code-search-dialog"
          restoreFocus={restoreFocusRef}
        >
          <div className="command-palette__field">
            <Search aria-hidden="true" size={16} />
            <OctantListboxInput
              activeDescendantId={active >= 0 ? optionId(active) : undefined}
              aria-label={label}
              autoComplete="off"
              controlsId={RESULTS_ID}
              expanded={matches.length > 0}
              onChange={(event) => {
                setQuery(event.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={(event) => {
                listbox.handleKeyDown(event);
              }}
              onCompositionStart={() => setComposing(true)}
              onCompositionEnd={() => setComposing(false)}
              placeholder={scope === "path" ? "Go to file" : "Find in repository"}
              ref={inputRef}
              value={query}
            />
            {/* Named by its own word: the no-match line's link is Clear search. */}
            {query === "" ? null : (
              <OctantButton size="sm" variant="ghost" onClick={clearQuery}>
                Clear
              </OctantButton>
            )}
          </div>
          {scope !== "content" || files === undefined ? null : (
            <CodeWorkspaceReplace
              client={files}
              drafts={drafts}
              threadId={threadId}
              checkoutId={checkoutId}
              query={trimmed}
              matches={resultQuery === trimmed && !searching ? matches : []}
              truncated={truncated}
              readOnly={props.readOnly ?? true}
            />
          )}
          {/* One live line: the count above the results, or, with none, the
              one line where the first row would stand, with Clear search
              after it when nothing matched. */}
          <div className="code-search-dialog__body">
            <div className="code-search-dialog__status" data-line={line ? "true" : undefined}>
              <p aria-atomic="true" aria-live="polite" role="status">
                {statusMessage}
              </p>
              {noMatch ? (
                <OctantButton onClick={clearQuery} type="button" variant="link">
                  Clear search
                </OctantButton>
              ) : null}
            </div>
            <OctantListbox
              activeDescendantId={active >= 0 ? optionId(active) : undefined}
              aria-label="Search results"
              className="command-palette__results"
              id={RESULTS_ID}
            >
              {matches.map((match, index) => (
                <OctantListboxOption
                  as="div"
                  className="command-palette__result"
                  data-active={index === active}
                  id={optionId(index)}
                  key={`${String(match.path)}:${match.scope === "content" ? match.line : 0}:${index}`}
                  onClick={() => open(match)}
                  onMouseMove={() => setActiveIndex(index)}
                  selected={index === active}
                >
                  <span className="command-palette__result-title">
                    <FileGlyph path={match.path} />
                    {match.folder === undefined ? "" : `${folderName(match.folder)}/`}
                    {match.scope === "content"
                      ? `${String(match.path)}:${match.line}`
                      : String(match.path)}
                  </span>
                  {match.scope === "content" ? (
                    <span className="command-palette__result-detail" title={match.preview}>
                      {match.preview}
                    </span>
                  ) : null}
                  <span
                    aria-hidden={index !== active}
                    className="command-palette__result-hint"
                    data-visible={index === active}
                  >
                    <OctantEnterKey />
                  </span>
                </OctantListboxOption>
              ))}
            </OctantListbox>
          </div>
        </OctantDialog>
      )}
    </OctantDialogPresence>
  );
}

/** The last segment of an extra folder's path, which is how a person knows it. */
function folderName(folder: string): string {
  return folder.slice(folder.lastIndexOf("/") + 1);
}
