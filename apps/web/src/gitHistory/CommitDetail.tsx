import { ArrowLeft, Ellipsis, X } from "../ui/icons";
import { DiffStat } from "../ui/DiffStat";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { lazy, memo, Suspense, useContext, useEffect, useMemo, useState, useRef } from "react";
import type { GitHistoryClient } from "@octant/client-runtime/git-history-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { CodeCheckoutId, CodeDiffLayout } from "@octant/contracts/checkout-threads";
import type { GitHistoryDetail } from "@octant/contracts/git-history";
import {
  diffModelLineNumbers,
  parseUnifiedDiff,
  type ParsedDiffFile,
} from "../checkout/unifiedDiff";
import { inferDiffLanguage } from "../checkout/inferDiffLanguage";
import { useDiffDisplay, useDiffSides } from "../checkout/diffDisplayMask";
import { DiffPath, UnifiedDiffList } from "../checkout/UnifiedDiffList";
import { FileGlyph } from "../checkout/FileGlyph";
import { useCodeDiffIgnoreWhitespace } from "../checkout/codeDiffWhitespacePreference";
import { DIFF_MENU_LABEL, diffViewMenu } from "../checkout/diffViewMenu";
import { ReviewViewShownContext } from "../checkout/reviewToolbarSlot";
import { useDockBarControls } from "../shell/dockBarControls";
import { OctantIconButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { OctantAlert } from "../ui/base/OctantAlert";
import { interfaceLocale } from "../theme/interfaceLocale";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { absoluteTimeFormatter } from "../lib/relativeTime";

const MonacoDiffAdapter = lazy(() =>
  import("../checkout/MonacoDiffAdapter").then((module) => ({ default: module.MonacoDiffAdapter })),
);
/** A message longer than this folds, so the files it is about stay in sight. */
const MESSAGE_LINES = 16;

export function CommitDetail(props: {
  readonly reader: GitHistoryClient;
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
  readonly oid: string;
  /** Its subject as the list has it, which names it while the rest is read. */
  readonly subject: string;
  /** The list stands beside it, so it is closed there rather than left. */
  readonly beside: boolean;
  readonly onBack: () => void;
}) {
  const [parent, setParent] = useState(0);
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    back.current?.focus();
  }, []);
  const [detail, setDetail] = useState<GitHistoryDetail>();
  const [message, setMessage] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [layout, setLayout] = useState<CodeDiffLayout>("unified");
  const [fileId, setFileId] = useState("");
  const [ignoreWhitespace, setIgnoreWhitespace] = useCodeDiffIgnoreWhitespace();
  useEffect(() => {
    const controller = new AbortController();
    setDetail(undefined);
    setMessage(undefined);
    props.reader
      .read(
        {
          kind: "commit",
          threadId: props.threadId,
          checkoutId: props.checkoutId,
          oid: props.oid,
          parent,
          ...(ignoreWhitespace ? { ignoreWhitespace: true } : {}),
        },
        controller.signal,
      )
      .then(
        (result) => {
          if (controller.signal.aborted) return;
          if (result.status === "commit") setDetail(result);
          else
            setMessage(
              result.status === "unavailable" ? result.message : "The commit could not be loaded.",
            );
        },
        () => {
          if (!controller.signal.aborted)
            setMessage("The commit could not be loaded. Retry the request.");
        },
      );
    return () => controller.abort();
  }, [props.reader, props.threadId, props.checkoutId, props.oid, parent, retry, ignoreWhitespace]);
  const files = useMemo(() => parseUnifiedDiff(detail?.diff ?? ""), [detail?.diff]);
  const body =
    detail === undefined
      ? ""
      : (detail.message.startsWith(detail.commit.subject)
          ? detail.message.slice(detail.commit.subject.length)
          : detail.message
        ).trim();
  const display = useDiffDisplay();
  const selectedIndex = Math.max(
    0,
    files.findIndex((file) => file.id === fileId),
  );
  const selected = files[selectedIndex];
  const sides = useDiffSides(layout === "side-by-side" ? selected : undefined);
  const lineNumbers = useMemo(
    () => (selected === undefined ? undefined : diffModelLineNumbers(selected)),
    [selected],
  );
  const shown = useContext(ReviewViewShownContext);
  const hosted =
    useDockBarControls(
      shown
        ? [
            {
              ...diffViewMenu({
                layout: {
                  value: layout,
                  defaultValue: "unified",
                  onChange: setLayout,
                  onReset: () => setLayout("unified"),
                },
                whitespace: { value: ignoreWhitespace, onChange: setIgnoreWhitespace },
              }),
              kind: "menu",
              id: "commit-more",
              label: DIFF_MENU_LABEL,
              icon: Ellipsis,
            },
          ]
        : [],
    ) !== undefined;
  return (
    <section className="git-history__reader" aria-label="Commit details">
      {/* One button in both places, so a pane that is made wider or narrower
          keeps the keyboard on it. */}
      <div
        className="git-history__toolbar git-history__commit-bar"
        data-beside={props.beside ? "true" : undefined}
      >
        <OctantIconButton
          label={props.beside ? "Close commit" : "Back to history"}
          onClick={props.onBack}
          ref={back}
        >
          {props.beside ? (
            <X aria-hidden="true" size={16} />
          ) : (
            <ArrowLeft aria-hidden="true" size={16} />
          )}
        </OctantIconButton>
        <h2 className="oct-subject-title">{props.subject}</h2>
      </div>
      <div className="git-history__detail">
        {message === undefined ? null : (
          <OctantAlert
            className="git-history__notice"
            onRetry={() => setRetry((value) => value + 1)}
            tone="danger"
          >
            {message}
          </OctantAlert>
        )}
        {detail === undefined ? null : (
          <header className="git-history__commit-header">
            <p>
              {detail.commit.author} ·{" "}
              <time dateTime={detail.commit.authoredAt}>
                {absoluteTimeFormatter.format(detail.commit.authoredAt)}
              </time>{" "}
              · <code title={props.oid}>{props.oid.slice(0, 10)}</code>
              {detail.commit.parents.length > 1
                ? null
                : detail.parent === null
                  ? " · First commit"
                  : ` · Compared with ${detail.parent.slice(0, 10)}`}
            </p>
            {body === "" ? null : body.split("\n").length > MESSAGE_LINES ? (
              <OctantCollapsible className="git-history__message" summary="Commit message">
                <pre>{body}</pre>
              </OctantCollapsible>
            ) : (
              <pre className="git-history__message">{body}</pre>
            )}
            {detail.commit.parents.length > 1 ? (
              <OctantSelectField
                aria-label="Compare with parent"
                value={String(parent)}
                onValueChange={(value) => setParent(Number(value))}
                options={detail.commit.parents.map((oid, index) => ({
                  id: String(index),
                  label: `Parent ${index + 1} · ${oid.slice(0, 7)}`,
                }))}
              />
            ) : null}
          </header>
        )}
        {/* How much changed, right over it, and how it is drawn where no bar holds
          that. It stands while the comparison is read again, so the control in
          use keeps its focus. */}
        <div className="git-history__compare">
          {detail === undefined ? null : (
            <p>
              {detail.files.toLocaleString("en")}{" "}
              {detail.files === 1 ? "changed file" : "changed files"}{" "}
              <DiffStat additions={detail.insertions} deletions={detail.deletions} />
            </p>
          )}
          {hosted ? null : (
            <>
              <WhitespaceToggle value={ignoreWhitespace} onChange={setIgnoreWhitespace} />
              <OctantToggleGroup
                aria-label="Diff layout"
                value={[layout]}
                onValueChange={(values) => {
                  const value = values[0];
                  if (value === "unified" || value === "side-by-side") setLayout(value);
                }}
              >
                <OctantToggleGroupItem value="unified">Unified</OctantToggleGroupItem>
                <OctantToggleGroupItem value="side-by-side">Side by side</OctantToggleGroupItem>
              </OctantToggleGroup>
            </>
          )}
        </div>
        {detail === undefined ? (
          message === undefined ? (
            <OctantEmpty state="loading" title="Loading commit" />
          ) : null
        ) : (
          <>
            {detail.truncated ? (
              <p className="git-history__notice" role="note">
                This commit exceeds the preview limit. The diff or message is incomplete; totals
                describe the full change.
              </p>
            ) : null}
            {files.length === 0 ? (
              <p className="git-history__notice">No file changes against this parent.</p>
            ) : (
              <>
                {layout === "unified" ? (
                  <div className="git-history__diffs">
                    {files.map((file, index) => (
                      <CommitFileDiff key={file.id} file={file} initiallyOpen={index < 5} />
                    ))}
                  </div>
                ) : selected === undefined ? null : (
                  <div className="git-history__split">
                    <OctantSelectField
                      aria-label="Changed file"
                      value={display.enabled ? String(selectedIndex) : selected.id}
                      onValueChange={(value) =>
                        setFileId(display.enabled ? (files[Number(value)]?.id ?? "") : value)
                      }
                      options={files.map((file, index) => ({
                        // The select writes its value to a hidden input. File IDs contain paths.
                        id: display.enabled ? String(index) : file.id,
                        label: display.text(file.path),
                      }))}
                    />
                    <p>Changed regions only. Unchanged parts of the file are omitted.</p>
                    {selected.binary || sides === undefined ? (
                      <p>This file has no textual diff.</p>
                    ) : (
                      <Suspense
                        fallback={<OctantEmpty state="loading" title="Loading comparison" />}
                      >
                        <MonacoDiffAdapter
                          key={String(display.enabled)}
                          ariaLabel={`Diff for ${display.text(selected.path)}`}
                          language={inferDiffLanguage(selected.path)}
                          modelUriBase={`octant-code://history/${props.threadId}/${props.checkoutId}/${props.oid}/${parent}/${display.enabled ? selectedIndex : encodeURIComponent(selected.path)}`}
                          original={sides.original}
                          modified={sides.modified}
                          {...(lineNumbers === undefined ? {} : { lineNumbers })}
                          renderSideBySide
                        />
                      </Suspense>
                    )}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}

export function WhitespaceToggle(props: {
  readonly value: boolean;
  readonly onChange: (value: boolean) => void;
}) {
  return (
    <label className="git-history__whitespace">
      <OctantCheckbox
        checked={props.value}
        onChange={(event) => props.onChange(event.target.checked)}
      />
      <span>Ignore whitespace</span>
    </label>
  );
}

const CommitFileDiff = memo(function CommitFileDiff(props: {
  readonly file: ParsedDiffFile;
  readonly initiallyOpen: boolean;
}) {
  const display = useDiffDisplay();
  const [open, setOpen] = useState(props.initiallyOpen);
  const { lineCount, visibleFiles } = useMemo(() => {
    const count = props.file.hunks.reduce((total, hunk) => total + hunk.lines.length, 0);
    let remaining = 2000;
    const visible: ParsedDiffFile = {
      ...props.file,
      hunks: props.file.hunks.flatMap((hunk) => {
        if (remaining === 0) return [];
        const lines = hunk.lines.slice(0, remaining);
        remaining -= lines.length;
        return [{ ...hunk, lines }];
      }),
    };
    return { lineCount: count, visibleFiles: [visible] as const };
  }, [props.file]);
  return (
    <OctantCollapsible
      className="git-history__file"
      onToggle={(event) => setOpen(event.currentTarget.open)}
      open={open}
      summaryClassName="git-history__file-head"
      summary={
        <>
          <FileGlyph path={display.text(props.file.path)} />
          <span className="git-history__file-name" title={display.text(props.file.path)}>
            <DiffPath path={display.text(props.file.path)} />
          </span>{" "}
          <span className="git-history__file-change">
            {props.file.binary ? (
              "No textual diff"
            ) : (
              <DiffStat
                additions={props.file.additions}
                deletions={props.file.deletions}
                sides="changed"
              />
            )}
          </span>
        </>
      }
    >
      {open ? (
        <>
          <UnifiedDiffList files={visibleFiles} />
          {lineCount > 2000 ? (
            <p className="git-history__notice">
              Showing the first 2,000 diff lines. Use Side by side to inspect the full available
              preview.
            </p>
          ) : null}
        </>
      ) : null}
    </OctantCollapsible>
  );
});
