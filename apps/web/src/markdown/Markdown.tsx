import {
  CANVAS_FILE_REFERENCE_HREF,
  CANVAS_INLINE_REFERENCE_HREF,
} from "@octant/contracts/canvas-inline-reference";
import { parseConnectedGithubPullRequestUrl } from "@octant/domain";
import {
  PullRequestReferenceChip,
  pullRequestCatalogKey,
  usePullRequestCatalog,
  usePullRequestThreadScope,
  type HeldPullRequestFact,
} from "../checkout/PullRequestReferenceCatalog";
import { MarkdownFileActionsContext, MarkdownLinkActionsContext } from "./markdownLinkActions";
import type { MarkdownNode } from "./parseMarkdownTree";
import { citedFileFromCode, citedFileFromHref, type CitedFile } from "./citedFile";
import {
  Children,
  Fragment,
  createContext,
  isValidElement,
  memo,
  useContext,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { LazyInlineReferenceLink } from "../canvas/references/LazyInlineReferenceLink";
import { CodeBlock } from "../transcript/CodeBlock";
import { AppWindow, ExternalLink, Link } from "../ui/icons";
import { READING_LINK_CLASS } from "../ui/InlineReference";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import {
  OctantContextMenuContent,
  OctantContextMenuItem,
  OctantContextMenuRoot,
  OctantContextMenuTrigger,
} from "../ui/base/OctantContextMenu";

// A pair of whole counts in prose, such as "+112/−23" or "+4,088 -174".
// Require both signs and word separation from paths, units and decimal fractions.
const DIFF_COUNTS =
  /(?<=^|[\s([{])(\+\d+(?:,\d{3})*)([ \t]*\/[ \t]*|[ \t]+)([−-]\d+(?:,\d{3})*)(?=[.,;:!?]?(?:$|[\s)\]}]))/gu;

export function renderDiffCounts(text: string): ReactNode {
  if (!text.includes("+")) return text;
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const match of text.matchAll(DIFF_COUNTS)) {
    const [pair, added, separator, removed] = match;
    parts.push(
      <Fragment key={match.index}>
        {text.slice(cursor, match.index)}
        <span data-diff-kind="addition">{added}</span>
        {separator}
        <span data-diff-kind="deletion">{removed}</span>
      </Fragment>,
    );
    cursor = match.index + pair.length;
  }
  if (cursor === 0) return text;
  parts.push(text.slice(cursor));
  return parts;
}

/**
 * Transforms a run of plain text into nodes. The renderer applies it to text
 * that sits directly inside a block or an emphasis, and nowhere else — a URL
 * or a code span is not prose and must survive verbatim.
 */
export type MarkdownTextTransform = (text: string) => ReactNode;

export interface MarkdownProps {
  readonly body: string;
  /** Keep labels without exposing or acting on a display-only URL. */
  readonly omitLinkTargets?: boolean;
  readonly className?: string;
  /** Hide unsupported GitHub HTML instead of showing its source in a review. */
  readonly skipHtml?: boolean;
  readonly transformText?: MarkdownTextTransform;
  /**
   * When provided, task-list checkboxes (`- [ ]` / `- [x]`) render as enabled,
   * controlled checkboxes and report their 0-based task index on toggle.
   */
  readonly onToggleTaskCheckbox?: (taskIndex: number) => void;
  /**
   * A Canvas document's prose: links to `#block-<id>` and `#footnote-<n>` are
   * kept as links within the document (a footnote call raised as a
   * superscript), and a Canvas or a thread named by an `octant:` link is
   * checked and drawn as a reference, instead of being dropped as non-web
   * addresses.
   */
  readonly documentFragments?: boolean;
  /**
   * Draws the text as a picture of itself, as a slide does: a code block has
   * no copy control, a path in code or a link opens no file, and a table
   * keeps no scroll stop for the keyboard.
   */
  readonly still?: boolean;
}

/*
 * The transform reaches the parts through context rather than a closure,
 * because the component map has to be built once. Rebuilding it per render
 * gives every part a new function identity, which React reads as a different
 * component type: it then unmounts the old nodes and mounts new ones on every
 * render, silently dropping the text selection, focus, and scroll position
 * that pointed at them.
 */
const TextTransform = createContext<MarkdownTextTransform | undefined>(undefined);
const TaskCheckboxToggle = createContext<
  ((event: ChangeEvent<HTMLInputElement>) => void) | undefined
>(undefined);
const StillText = createContext(false);

/**
 * What a link inside rendered Markdown can do beyond opening externally. The
 * shell provides it: a thread surface offers an in-app Browser open bound to
 * its own thread, and every surface offers the host's external open. With no
 * provider the anchor still copies its URL and opens in a browser tab.
 */

/**
 * The one Markdown renderer. Two hand-written parsers stood here before, each
 * supporting a different subset — one had lists, quotes and links but no
 * italics, the other had italics but none of those — so the same document read
 * differently depending on which surface showed it.
 *
 * Raw HTML is not rendered: `react-markdown` ignores it unless a rehype plugin
 * puts it back, and none is added here. That matters because most of what this
 * renders is model output.
 *
 * Memoized on its props because `react-markdown` parses `body` on every
 * render, and a streaming reply re-renders every earlier reply in the thread
 * once per text delta. `body` compares by value, so a finished reply keeps its
 * parse as long as the caller hands it a stable `transformText`.
 */
export const Markdown = memo(function Markdown(props: MarkdownProps) {
  const blocks = settledMarkdownBlocks(props.body);
  const containerRef = useRef<HTMLDivElement>(null);
  const handleToggleTaskCheckbox = useMemo(
    () =>
      props.onToggleTaskCheckbox === undefined
        ? undefined
        : (event: ChangeEvent<HTMLInputElement>) => {
            const container = containerRef.current;
            if (container === null) return;
            const checkboxes = Array.from(container.querySelectorAll('input[type="checkbox"]'));
            const index = checkboxes.indexOf(event.currentTarget);
            if (index >= 0) props.onToggleTaskCheckbox?.(index);
          },
    [props.onToggleTaskCheckbox],
  );
  return (
    <div ref={containerRef} className={props.className}>
      <TextTransform value={props.transformText ?? renderDiffCounts}>
        <TaskCheckboxToggle value={handleToggleTaskCheckbox}>
          <StillText value={props.still === true}>
            {blocks.map((block, index) => (
              // Index keys are right here: blocks only ever grow at the end while a
              // reply streams, so an earlier index always names the same block.
              <MarkdownBlock
                body={block}
                omitLinkTargets={props.omitLinkTargets === true}
                documentFragments={props.documentFragments === true}
                index={index}
                key={index}
                skipHtml={props.skipHtml}
              />
            ))}
          </StillText>
        </TaskCheckboxToggle>
      </TextTransform>
    </div>
  );
});

/**
 * One top-level run of the document. Memoized on its text, so while a reply
 * streams only the trailing block parses again; every settled block above it
 * keeps its parse and its nodes.
 */
const MarkdownBlock = memo(function MarkdownBlock(props: {
  readonly body: string;
  readonly omitLinkTargets: boolean;
  readonly index: number;
  readonly skipHtml: boolean | undefined;
  readonly documentFragments: boolean;
}) {
  return (
    <>
      {/* The single renderer separates sibling blocks with a newline text node;
          keep it so split and whole documents produce the same DOM. */}
      {props.index === 0 ? null : "\n"}
      <ReactMarkdown
        components={components}
        skipHtml={props.skipHtml}
        remarkPlugins={remarkPlugins}
        urlTransform={
          props.omitLinkTargets
            ? () => ""
            : props.documentFragments
              ? documentFragmentOrHttpUrls
              : threadOrHttpUrls
        }
      >
        {props.body}
      </ReactMarkdown>
    </>
  );
});

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
const DEFINITION_LINE = /^ {0,3}\[[^\]]+\]:/;
const CONTINUES_PREVIOUS_BLOCK = /^(\s|[-*+>|]|\d+[.)])/;

/**
 * Splits a document at blank lines that end a top-level block, and only where
 * a split cannot change what the whole document renders. A chunk that starts
 * indented, with a list or quote marker, or with a table pipe may belong to
 * the block above (a loose list, a list item's paragraph), so it stays joined.
 * A blank line inside a fence is code, not a boundary. Link and footnote
 * definitions resolve across the whole document, so a document with any
 * outside fenced code is parsed whole.
 */
export function settledMarkdownBlocks(body: string): ReadonlyArray<string> {
  const lines = body.split("\n");
  const blocks: string[] = [];
  let current: string[] = [];
  let fence: string | undefined;
  let afterBlank = false;
  for (const line of lines) {
    if (fence === undefined && DEFINITION_LINE.test(line)) return [body];
    if (fence === undefined && afterBlank && line.trim() !== "") {
      if (!CONTINUES_PREVIOUS_BLOCK.test(line) && current.some((entry) => entry.trim() !== "")) {
        blocks.push(current.join("\n"));
        current = [];
      }
      afterBlank = false;
    }
    current.push(line);
    const opener = FENCE_OPEN.exec(line)?.[1];
    if (fence === undefined) {
      if (opener !== undefined) fence = opener;
      else if (line.trim() === "") afterBlank = true;
    } else if (
      opener !== undefined &&
      opener[0] === fence[0] &&
      opener.length >= fence.length &&
      line.trim() === opener
    ) {
      fence = undefined;
    }
  }
  blocks.push(current.join("\n"));
  return blocks;
}

const remarkPlugins = [remarkGfm];

/** Render an already projected tree with the normal components. Parsing
 * substitutions as Markdown again could turn a hidden URL into prose. */
export function StaticMarkdown(props: { readonly tree: MarkdownNode; readonly className: string }) {
  return (
    <div className={props.className}>
      <TextTransform value={renderDiffCounts}>
        <TaskCheckboxToggle value={undefined}>
          <StillText value={true}>
            <ReactMarkdown
              components={components}
              remarkPlugins={[() => () => props.tree]}
              urlTransform={() => ""}
            />
          </StillText>
        </TaskCheckboxToggle>
      </TextTransform>
    </div>
  );
}

/**
 * Applies the transform to this part's own text and leaves everything else
 * alone. Nested emphasis and list items reach their own part, so each handles
 * the text it directly owns and the recursion falls out of the component tree.
 */
function useProse(children: ReactNode): ReactNode {
  const transform = useContext(TextTransform);
  if (transform === undefined) return children;
  return Children.map(children, (child) => (typeof child === "string" ? transform(child) : child));
}

function Prose(props: { readonly children: ReactNode }) {
  return <>{useProse(props.children)}</>;
}

const components: Components = {
  // A fenced block always arrives wrapped in `pre`, which is how it is told
  // apart from an inline span without guessing from the class or a newline.
  pre: ({ children }) => <MarkdownPre>{children}</MarkdownPre>,
  code: ({ children }) => <MarkdownCode>{children}</MarkdownCode>,
  // An image is named, never fetched. `![](https://…)` in model output or in an
  // agent-written document would otherwise reach that host the moment the text
  // rendered, with no one having clicked anything — and the URL itself carries
  // whatever the author put in it. Neither parser this replaced could render an
  // image at all, so loading one is not a behaviour anything here relies on.
  img: ({ alt, src }) => (
    <span className="markdown-image" title={typeof src === "string" ? src : undefined}>
      {alt === undefined || alt === "" ? "Image" : alt}
    </span>
  ),
  // Emphasis inside a link still belongs to its label. Transforming its text
  // as prose could colour a path or put a second interactive reference inside.
  a: ({ href, children }) => (
    <TextTransform value={undefined}>
      {href === undefined || href === "" ? (
        children
      ) : isDocumentFragment(href) ? (
        <DocumentFragmentLink href={href}>{children}</DocumentFragmentLink>
      ) : isInlineReference(href) ? (
        <LazyInlineReferenceLink href={href} name={collectText(children)}>
          {children}
        </LazyInlineReferenceLink>
      ) : isHttpUrl(href) ? (
        <MarkdownLink href={href}>{children}</MarkdownLink>
      ) : (
        <MarkdownFileLink href={href}>{children}</MarkdownFileLink>
      )}
    </TextTransform>
  ),
  p: ({ children }) => (
    <p>
      <Prose>{children}</Prose>
    </p>
  ),
  li: ({ children }) => (
    <li>
      <Prose>{children}</Prose>
    </li>
  ),
  h1: ({ children }) => (
    <h2>
      <Prose>{children}</Prose>
    </h2>
  ),
  h2: ({ children }) => (
    <h2>
      <Prose>{children}</Prose>
    </h2>
  ),
  h3: ({ children }) => (
    <h3>
      <Prose>{children}</Prose>
    </h3>
  ),
  h4: ({ children }) => (
    <h4>
      <Prose>{children}</Prose>
    </h4>
  ),
  h5: ({ children }) => (
    <h4>
      <Prose>{children}</Prose>
    </h4>
  ),
  h6: ({ children }) => (
    <h4>
      <Prose>{children}</Prose>
    </h4>
  ),
  strong: ({ children }) => (
    <strong>
      <Prose>{children}</Prose>
    </strong>
  ),
  em: ({ children }) => (
    <em>
      <Prose>{children}</Prose>
    </em>
  ),
  del: ({ children }) => (
    <del>
      <Prose>{children}</Prose>
    </del>
  ),
  table: ({ children }) => <MarkdownTable>{children}</MarkdownTable>,
  td: ({ children }) => (
    <td>
      <Prose>{children}</Prose>
    </td>
  ),
  th: ({ children }) => (
    <th>
      <Prose>{children}</Prose>
    </th>
  ),
  input: ({ type, checked, disabled, className }) => (
    <MarkdownTaskInput checked={checked} className={className} disabled={disabled} type={type} />
  ),
};

/** A fenced block, drawn with its copy control unless the text is still. */
function MarkdownPre(props: { readonly children?: ReactNode }) {
  const still = useContext(StillText);
  const fence = Children.toArray(props.children).find(isValidElement);
  const fenceProps = (fence?.props ?? {}) as {
    readonly className?: string;
    readonly children?: ReactNode;
  };
  const language = /language-([^\s]+)/.exec(fenceProps.className ?? "")?.[1];
  const code = collectText(fenceProps.children).replace(/\n$/, "");
  return <CodeBlock code={code} still={still} {...(language === undefined ? {} : { language })} />;
}

/** A wide table scrolls in its own wrap, which the keyboard can reach unless the text is still. */
function MarkdownTable(props: { readonly children?: ReactNode }) {
  const still = useContext(StillText);
  return (
    <div className="markdown-table-wrap" {...(still ? {} : { tabIndex: 0 })}>
      <table>{props.children}</table>
    </div>
  );
}

function MarkdownTaskInput(props: {
  readonly type: string | undefined;
  readonly checked: boolean | undefined;
  readonly disabled: boolean | undefined;
  readonly className: string | undefined;
}) {
  const onToggle = useContext(TaskCheckboxToggle);
  if (props.type !== "checkbox") return null;
  if (onToggle !== undefined) {
    return (
      <OctantCheckbox
        aria-label="Checklist item"
        checked={Boolean(props.checked)}
        className={props.className}
        disabled={false}
        onChange={onToggle}
      />
    );
  }
  return (
    <OctantCheckbox
      aria-label="Checklist item"
      checked={Boolean(props.checked)}
      className={props.className}
      disabled={props.disabled ?? true}
      readOnly
    />
  );
}

function collectText(node: ReactNode): string {
  return Children.toArray(node)
    .map((child) => {
      if (typeof child === "string") return child;
      if (typeof child === "number") return String(child);
      if (isValidElement(child)) {
        return collectText((child.props as { readonly children?: ReactNode }).children);
      }
      return "";
    })
    .join("");
}

/**
 * Links reach the page only as `http` or `https`. Anything else — `javascript:`
 * most of all — renders as its own text, with no anchor around it. A target
 * that names a file is kept as written for the file link below, which is a
 * button, never an anchor: resolved as a URL, `/Users/me/app.ts` became a
 * link to the app's own address.
 */
function onlyHttpUrls(url: string): string {
  if (citedFileFromHref(url) !== undefined) return url;
  try {
    const parsed = new URL(url, window.location.href);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : "";
  } catch {
    return "";
  }
}

const DOCUMENT_FRAGMENT = /^#(block-[A-Za-z0-9][A-Za-z0-9._:-]{0,127}|footnote-\d{1,3})$/u;

function isDocumentFragment(href: string): boolean {
  return DOCUMENT_FRAGMENT.test(href);
}

/** A Canvas, a thread or a Project file a Canvas document names inline. */
function isInlineReference(href: string): boolean {
  return CANVAS_INLINE_REFERENCE_HREF.test(href) || CANVAS_FILE_REFERENCE_HREF.test(href);
}

/**
 * A reply may name a thread as well as a web page. The link opens nothing by
 * itself: it is drawn as the thread's reference only where this window lists
 * the thread, and as its own words anywhere else.
 */
function threadOrHttpUrls(url: string): string {
  return CANVAS_INLINE_REFERENCE_HREF.exec(url)?.[1] === "thread" ? url : onlyHttpUrls(url);
}

/**
 * A Canvas document keeps its own fragments and the Canvases, threads and
 * Project files it names, and every other link as the transcript does.
 */
function documentFragmentOrHttpUrls(url: string): string {
  return isDocumentFragment(url) || isInlineReference(url) ? url : onlyHttpUrls(url);
}

/**
 * A link to a block or a footnote of the same Canvas document. It scrolls the
 * target into view inside the document rather than changing the window's
 * address, which belongs to the app. A footnote call is raised.
 */
function DocumentFragmentLink(props: { readonly href: string; readonly children: ReactNode }) {
  const footnote = props.href.startsWith("#footnote-");
  const link = (
    <a
      className={footnote ? "canvas-footnote-call" : "canvas-cross-reference"}
      href={props.href}
      onClick={(event: ReactMouseEvent<HTMLAnchorElement>) => {
        const root = event.currentTarget.closest(".canvas-view") ?? document;
        const target = root.querySelector(`[id="${CSS.escape(props.href.slice(1))}"]`);
        if (!(target instanceof HTMLElement)) return;
        event.preventDefault();
        target.scrollIntoView({ behavior: "smooth", block: "start" });
        if (target.tabIndex < 0) target.setAttribute("tabindex", "-1");
        target.focus({ preventScroll: true });
      }}
    >
      {props.children}
    </a>
  );
  return footnote ? <sup>{link}</sup> : link;
}

function isHttpUrl(href: string): boolean {
  return /^https?:\/\//iu.test(href);
}

/**
 * A link to a file the reply cites. Where the surface can show the thread's
 * files it opens the file there; elsewhere it is the link's text.
 */
function MarkdownFileLink(props: { readonly href: string; readonly children: ReactNode }) {
  const actions = useContext(MarkdownFileActionsContext);
  const still = useContext(StillText);
  const file = citedFileFromHref(props.href);
  if (actions === undefined || file === undefined || still) return <>{props.children}</>;
  return (
    <CitedFileButton file={file} onOpen={actions.openCitedFile}>
      {props.children}
    </CitedFileButton>
  );
}

/**
 * Inline code; a span that reads as a file path opens that file where the
 * surface can, unless the text is still.
 */
function MarkdownCode(props: { readonly children?: ReactNode }) {
  const actions = useContext(MarkdownFileActionsContext);
  const still = useContext(StillText);
  const file =
    actions === undefined || still ? undefined : citedFileFromCode(collectText(props.children));
  if (actions === undefined || file === undefined) return <code>{props.children}</code>;
  return (
    <CitedFileButton file={file} onOpen={actions.openCitedFile}>
      <code>{props.children}</code>
    </CitedFileButton>
  );
}

function CitedFileButton(props: {
  readonly file: CitedFile;
  readonly onOpen: (file: CitedFile) => void;
  readonly children: ReactNode;
}) {
  const where = props.file.line === undefined ? "" : ` at line ${props.file.line}`;
  return (
    <OctantButton
      className={`markdown-cited-file ${READING_LINK_CLASS}`}
      onClick={() => props.onOpen(props.file)}
      title={`Open ${props.file.path}${where}`}
      type="button"
      variant="bare"
    >
      {props.children}
    </OctantButton>
  );
}

/**
 * A rendered link. The desktop shell refuses every popup the renderer asks
 * for, so a bare target=_blank anchor is inert there: activation goes through
 * the pane's link actions — the in-app Browser when the surface can host one,
 * the host's external open otherwise. Right-click offers both plus the URL
 * itself, because a link the agent wrote is also a thing the person copies.
 */
function MarkdownLink(props: { readonly href: string; readonly children: ReactNode }) {
  const actions = useContext(MarkdownLinkActionsContext);
  const prCatalog = usePullRequestCatalog();
  const prThreadScope = usePullRequestThreadScope();
  const [menuMounted, setMenuMounted] = useState(false);
  const anchorRef = useRef<HTMLAnchorElement>(null);
  if (prCatalog !== undefined) {
    const matched = parseConnectedGithubPullRequestUrl(
      props.href,
      prCatalog.connectedRepositoryKeys ?? new Set(prCatalog.connectedRepositories.keys()),
    );
    if (matched !== undefined) {
      const repoKey = `${matched.owner}/${matched.name}`.toLowerCase();
      const projectId = prCatalog.connectedRepositories.get(repoKey);
      const prKey = pullRequestCatalogKey(matched.owner, matched.name, matched.number);
      const held = prCatalog.entriesByKey.get(prKey);
      const fact: HeldPullRequestFact | undefined =
        held ??
        (projectId === undefined
          ? undefined
          : {
              identity: {
                projectId,
                repositoryOwner: matched.owner,
                repositoryName: matched.name,
                number: matched.number,
              },
              state: "unknown",
            });
      if (fact !== undefined) {
        const text = collectText(props.children).trim();
        const sameProject =
          prThreadScope?.projectId !== undefined &&
          String(prThreadScope.projectId) === String(fact.identity.projectId);
        const defaultLabel = sameProject
          ? `#${String(matched.number)}`
          : `${matched.owner}/${matched.name}#${String(matched.number)}`;
        const label =
          text === "" || text === props.href || text === props.href.replace(/\/$/, "")
            ? defaultLabel
            : props.children;
        return <PullRequestReferenceChip fact={fact} label={label} />;
      }
    }
  }
  const openExternal = () => {
    if (actions?.openExternal !== undefined) {
      actions.openExternal(props.href);
      return;
    }
    globalThis.open?.(props.href, "_blank", "noopener,noreferrer");
  };
  const copyUrl = () => {
    const writeText = globalThis.navigator?.clipboard?.writeText;
    if (writeText === undefined) return;
    void writeText.call(globalThis.navigator.clipboard, props.href).catch(() => undefined);
  };
  const onLazyContextMenu = (event: ReactMouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    const { clientX, clientY } = event;
    // Mount the context menu only when a link is actually right-clicked so
    // link-heavy replies do not instantiate menu roots, portals, and icons per
    // anchor during normal rendering.
    flushSync(() => setMenuMounted(true));
    anchorRef.current?.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
      }),
    );
  };
  const anchor = (
    <a
      className={`${READING_LINK_CLASS} window-no-drag`}
      href={props.href}
      onClick={(event) => {
        event.preventDefault();
        if (actions?.openInApp !== undefined) {
          actions.openInApp(props.href);
          return;
        }
        openExternal();
      }}
      {...(menuMounted ? {} : { onContextMenu: onLazyContextMenu })}
      ref={anchorRef}
      rel="noreferrer"
      target="_blank"
    >
      {props.children}
    </a>
  );
  if (!menuMounted) return anchor;
  return (
    <OctantContextMenuRoot>
      <OctantContextMenuTrigger className="window-no-drag" render={anchor} />
      <OctantContextMenuContent>
        <OctantContextMenuItem
          closeOnClick
          disabled={actions?.openInApp === undefined}
          label="Open in Octant"
          onClick={() => actions?.openInApp?.(props.href)}
        >
          <span
            aria-hidden="true"
            className="flex size-(--oct-icon-md) items-center justify-center"
          >
            <AppWindow size={16} />
          </span>
          <span className="flex min-w-0 flex-1">Open in Octant</span>
        </OctantContextMenuItem>
        <OctantContextMenuItem closeOnClick label="Open in external browser" onClick={openExternal}>
          <span
            aria-hidden="true"
            className="flex size-(--oct-icon-md) items-center justify-center"
          >
            <ExternalLink size={16} />
          </span>
          <span className="flex min-w-0 flex-1">Open in external browser</span>
        </OctantContextMenuItem>
        <OctantContextMenuItem closeOnClick label="Copy URL" onClick={copyUrl}>
          <span
            aria-hidden="true"
            className="flex size-(--oct-icon-md) items-center justify-center"
          >
            <Link size={16} />
          </span>
          <span className="flex min-w-0 flex-1">Copy URL</span>
        </OctantContextMenuItem>
      </OctantContextMenuContent>
    </OctantContextMenuRoot>
  );
}
