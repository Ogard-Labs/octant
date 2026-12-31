import { useCallback, useState } from "react";
import type { CanvasDefinition } from "@octant/contracts/canvas";
import type {
  CanvasSuggestionChange,
  CanvasSuggestionDecision,
  CanvasSuggestionScope,
  CanvasSuggestionView,
} from "@octant/contracts/canvas-suggestion";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { ArrowDown, Check } from "../ui/icons";
import { watchScrollFade } from "../ui/scrollFade";
import {
  canvasSuggestionChangeView,
  canvasSuggestionChangesSentence,
  canvasSuggestionFieldsSentence,
  type CanvasSuggestionChangeView,
  type CanvasSuggestionWordRun,
} from "./canvasSuggestionComparison";

/** The dialog that holds the review names itself by its title and its sentence. */
export const CANVAS_SUGGESTION_REVIEW_TITLE_ID = "canvas-suggestion-review-title";
export const CANVAS_SUGGESTION_REVIEW_DESCRIPTION_ID = "canvas-suggestion-review-description";

// What happened, in the same three words on every row: a new order of the
// blocks and the Canvas's own fields are changes too, and the row's title
// already says which.
const CHANGE_WORDS: Readonly<Record<CanvasSuggestionChange["kind"], string>> = {
  added: "Added",
  removed: "Removed",
  changed: "Changed",
  order: "Changed",
  canvas: "Changed",
};

function changeCount(count: number): string {
  return count === 1 ? "1 change" : `${String(count)} changes`;
}

function decidedCount(suggestion: CanvasSuggestionView): number {
  const ids = new Set(suggestion.changes.map((change) => String(change.changeId)));
  return suggestion.decisions.filter((entry) => ids.has(String(entry.changeId))).length;
}

/** The line above the Canvas while the agent's suggestion waits for the person. */
export function CanvasSuggestionNotice(props: {
  readonly suggestion: CanvasSuggestionView;
  readonly onReview: () => void;
}) {
  const { suggestion } = props;
  const decided = decidedCount(suggestion);
  return (
    <div
      className="canvas-suggestion-notice"
      data-stale={suggestion.stale ? "true" : undefined}
      data-testid="canvas-suggestion-notice"
      role="status"
    >
      <span className="canvas-suggestion-notice__text">
        {suggestion.stale
          ? "The artifact changed after the agent suggested changes, so they can only be rejected."
          : `The agent suggests ${changeCount(suggestion.changes.length)}.`}
        {decided === 0 || suggestion.stale
          ? null
          : ` ${String(decided)} of ${String(suggestion.changes.length)} decided.`}
      </span>
      <OctantButton onClick={props.onReview} size="sm" type="button" variant="secondary">
        Review
      </OctantButton>
    </div>
  );
}

function WordRuns(props: { readonly runs: ReadonlyArray<CanvasSuggestionWordRun> }) {
  return (
    <p className="canvas-suggestion-review__words">
      {props.runs.map((run, index) =>
        run.kind === "same" ? (
          <span key={index}>{run.text}</span>
        ) : run.kind === "added" ? (
          <ins key={index}>
            <span className="visually-hidden">Added: </span>
            {run.text}
          </ins>
        ) : (
          <del key={index}>
            <span className="visually-hidden">Removed: </span>
            {run.text}
          </del>
        ),
      )}
    </p>
  );
}

function plural(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

function ChangeComparison(props: { readonly view: CanvasSuggestionChangeView }) {
  const { view } = props;
  switch (view.kind) {
    case "text": {
      // A change that keeps every word says what it does change, so it never
      // reads as nothing.
      const wordsChange = view.runs.some((run) => run.kind !== "same");
      return (
        <>
          <WordRuns runs={view.runs} />
          {view.change.kind === "changed" && (view.settings.length > 0 || !wordsChange) ? (
            <p className="canvas-suggestion-review__note">
              {canvasSuggestionChangesSentence(view.settings, "this block")}
            </p>
          ) : null}
        </>
      );
    }
    case "sheet": {
      const { sheet } = view;
      const notes = [
        ...(sheet.rowsAdded === 0 ? [] : [`${plural(sheet.rowsAdded, "row", "rows")} added`]),
        ...(sheet.rowsRemoved === 0 ? [] : [`${plural(sheet.rowsRemoved, "row", "rows")} removed`]),
        ...(sheet.columnsAdded === 0
          ? []
          : [`${plural(sheet.columnsAdded, "column", "columns")} added`]),
        ...(sheet.columnsRemoved === 0
          ? []
          : [`${plural(sheet.columnsRemoved, "column", "columns")} removed`]),
        ...sheet.sheetsAdded.map((name) => `Sheet “${name}” added`),
        ...sheet.sheetsRemoved.map((name) => `Sheet “${name}” removed`),
        ...(sheet.moreCells === 0
          ? []
          : [`${plural(sheet.moreCells, "more cell", "more cells")} changed`]),
        ...(sheet.otherwise ? ["Its formats, names, or tools changed too"] : []),
      ];
      return (
        <>
          {sheet.cells.length === 0 ? null : (
            <table className="canvas-suggestion-review__cells">
              <thead>
                <tr>
                  <th scope="col">Cell</th>
                  <th scope="col">Before</th>
                  <th scope="col">After</th>
                </tr>
              </thead>
              <tbody>
                {sheet.cells.map((cell) => (
                  <tr key={`${cell.sheet}!${cell.address}`}>
                    <th scope="row">
                      {cell.sheet} {cell.address}
                    </th>
                    <td>
                      {cell.before === "" ? (
                        <span className="canvas-suggestion-review__empty">Empty</span>
                      ) : (
                        <del>{cell.before}</del>
                      )}
                    </td>
                    <td>
                      {cell.after === "" ? (
                        <span className="canvas-suggestion-review__empty">Empty</span>
                      ) : (
                        <ins>{cell.after}</ins>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {notes.length === 0 ? null : (
            <p className="canvas-suggestion-review__note">{notes.join(". ")}.</p>
          )}
        </>
      );
    }
    case "deck":
      return (
        <>
          {view.slides.length === 0 ? null : (
            <ul className="canvas-suggestion-review__slides">
              {view.slides.map((slide) => (
                <li data-change={slide.kind} key={`${slide.kind}:${String(slide.place)}`}>
                  <span className="canvas-suggestion-review__kind">{CHANGE_WORDS[slide.kind]}</span>
                  <span>
                    Slide {slide.place} · {slide.title}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {view.otherwise ? (
            <p className="canvas-suggestion-review__note">
              The deck’s title, transition, header, or footer changed too.
            </p>
          ) : null}
        </>
      );
    case "order":
      return (
        <>
          <p className="canvas-suggestion-review__note">Before: {view.before.join(", ")}</p>
          <p className="canvas-suggestion-review__note">After: {view.after.join(", ")}</p>
        </>
      );
    case "canvas":
      return (
        <>
          {view.title === undefined ? null : (
            <p className="canvas-suggestion-review__words">
              <del>
                <span className="visually-hidden">Removed: </span>
                {view.title.before}
              </del>{" "}
              <ins>
                <span className="visually-hidden">Added: </span>
                {view.title.after}
              </ins>
            </p>
          )}
          <p className="canvas-suggestion-review__note">
            {canvasSuggestionFieldsSentence(view.fields)}
          </p>
        </>
      );
    case "block":
      return (
        <p className="canvas-suggestion-review__note">
          {view.change.kind === "added"
            ? "Adds this block."
            : view.change.kind === "removed"
              ? "Takes this block out."
              : "Changes this block."}
        </p>
      );
  }
}

const ANSWERS = [
  { decision: "accepted", word: "Accept" },
  { decision: "rejected", word: "Reject" },
] as const satisfies ReadonlyArray<{
  readonly decision: CanvasSuggestionDecision;
  readonly word: string;
}>;

export interface CanvasSuggestionReviewProps {
  readonly suggestion: CanvasSuggestionView;
  /** The Canvas the suggestion was made against; absent while it loads. */
  readonly base: CanvasDefinition | undefined;
  /** Why the Canvas the suggestion was made against could not be read. */
  readonly baseError?: string | undefined;
  readonly busy: boolean;
  /** What the host answered to the last decision, when it refused it. */
  readonly message?: string | undefined;
  readonly onDecide: (scope: CanvasSuggestionScope, decision: CanvasSuggestionDecision) => void;
  readonly onClose: () => void;
}

/**
 * How many changes lie below what the list shows, by their first row, with the
 * name and the answers. A cut that falls between two cards leaves whole cards
 * on screen, which looked like the whole list.
 */
function useChangesBelow() {
  const [below, setBelow] = useState(0);
  const listRef = useCallback((list: HTMLElement | null) => {
    if (list === null) return undefined;
    return watchScrollFade(list, () => {
      const end = list.getBoundingClientRect().bottom;
      const rows = [...list.querySelectorAll(".canvas-suggestion-review__head")];
      setBelow(rows.filter((row) => row.getBoundingClientRect().bottom > end).length);
    });
  }, []);
  return [below, listRef] as const;
}

/**
 * The agent's suggestion, change by change: what each does to the Canvas it
 * was made against, and the person's Accept or Reject for it. The host keeps
 * every decision and writes the accepted changes once none is left.
 */
export function CanvasSuggestionReview(props: CanvasSuggestionReviewProps) {
  const { suggestion, base } = props;
  const decisions = new Map(
    suggestion.decisions.map((entry) => [String(entry.changeId), entry.decision]),
  );
  const decided = decidedCount(suggestion);
  const [below, listRef] = useChangesBelow();
  const views =
    base === undefined
      ? undefined
      : suggestion.changes.map((change) =>
          canvasSuggestionChangeView(change, base, suggestion.definition),
        );
  return (
    <div
      className="canvas-suggestion-review"
      data-dialog-body="true"
      data-testid="canvas-suggestion-review"
    >
      <OctantDialogHeader
        description={
          suggestion.stale
            ? "The artifact changed after the agent suggested this, so it can only be rejected."
            : "Accept or reject each change. Once every change is decided, what you accepted becomes one version."
        }
        descriptionId={CANVAS_SUGGESTION_REVIEW_DESCRIPTION_ID}
        onClose={props.onClose}
        title="Suggested changes"
        titleId={CANVAS_SUGGESTION_REVIEW_TITLE_ID}
      />
      <div className="canvas-suggestion-review__body scroll-fade" ref={listRef}>
        {suggestion.earlierDecisionsCleared === true ? (
          <OctantAlert
            className="canvas-suggestion-review__replaced"
            layout="row"
            testId="canvas-suggestion-replaced"
          >
            The agent replaced its suggestion, so your earlier decisions were cleared.
          </OctantAlert>
        ) : null}
        {views === undefined ? (
          <p className="canvas-suggestion-review__note" role="status">
            {props.baseError ?? "Loading the artifact the agent started from…"}
          </p>
        ) : (
          <ol className="canvas-suggestion-review__list">
            {views.map((view) => {
              const changeId = String(view.change.changeId);
              const decision = decisions.get(changeId);
              return (
                <li
                  className="canvas-suggestion-review__change"
                  data-change={view.change.kind}
                  data-decision={decision}
                  data-testid="canvas-suggestion-change"
                  key={changeId}
                >
                  <div className="canvas-suggestion-review__head">
                    <span className="canvas-suggestion-review__kind">
                      {CHANGE_WORDS[view.change.kind]}
                    </span>
                    <span className="canvas-suggestion-review__label">{view.label}</span>
                    {/* The answers below say which was given; a stale suggestion has none. */}
                    {decision === undefined || !suggestion.stale ? null : (
                      <span className="canvas-suggestion-review__decision">
                        {decision === "accepted" ? "Accepted" : "Rejected"}
                      </span>
                    )}
                    {/* A stale suggestion is cleared whole, with Reject all. */}
                    {suggestion.stale ? null : (
                      <span className="canvas-suggestion-review__actions">
                        {ANSWERS.map((answer) => {
                          const chosen = decision === answer.decision;
                          return (
                            <OctantButton
                              aria-label={`${answer.word}: ${view.label}`}
                              aria-pressed={chosen}
                              className={chosen ? "canvas-suggestion-review__chosen" : undefined}
                              disabled={props.busy}
                              key={answer.decision}
                              onClick={() =>
                                props.onDecide(
                                  { kind: "change", changeId: view.change.changeId },
                                  answer.decision,
                                )
                              }
                              size="sm"
                              type="button"
                              variant={chosen || decision === undefined ? "secondary" : "ghost"}
                            >
                              {chosen ? <Check aria-hidden="true" size={12} /> : null}
                              {answer.word}
                            </OctantButton>
                          );
                        })}
                      </span>
                    )}
                  </div>
                  <div className="canvas-suggestion-review__comparison">
                    <ChangeComparison view={view} />
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
      {props.message === undefined ? null : (
        <OctantAlert className="canvas-suggestion-review__message" layout="row" tone="danger">
          {props.message}
        </OctantAlert>
      )}
      <OctantDialogFooter
        leading={
          <>
            <span className="canvas-suggestion-review__count">
              {String(decided)} of {String(suggestion.changes.length)} decided
            </span>
            {/* Hidden, not taken out, so nothing moves when the last change comes into view. */}
            <span className={`canvas-suggestion-review__below ${below === 0 ? "invisible" : ""}`}>
              <ArrowDown aria-hidden="true" size={12} />
              {below > 1 ? `${String(below)} more changes below` : "1 more change below"}
            </span>
          </>
        }
      >
        <OctantButton
          disabled={props.busy}
          onClick={() => props.onDecide({ kind: "all" }, "rejected")}
          type="button"
          variant="secondary"
        >
          Reject all
        </OctantButton>
        {suggestion.stale ? null : (
          <OctantButton
            disabled={props.busy || views === undefined}
            onClick={() => props.onDecide({ kind: "all" }, "accepted")}
            type="button"
          >
            Accept all
          </OctantButton>
        )}
      </OctantDialogFooter>
    </div>
  );
}
