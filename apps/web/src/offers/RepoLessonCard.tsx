import { useState } from "react";
import {
  decodeRepoLessonOffer,
  MAX_REPO_LESSON_RULE,
  type RepoLessonOffer,
  type RepoLessonPreview,
  type RepoLessonRequest,
} from "@octant/contracts";
import { AskAnswer, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { OctantInput } from "../ui/base/OctantInput";
import { strictOfferCard, type OfferCardProps } from "./strictOfferCard";

function RepoLessonCard({
  offer,
  repoLesson,
  onAnswered,
  error: refused,
}: OfferCardProps<RepoLessonOffer>) {
  const [rule, setRule] = useState(offer.rule ?? "");
  const [preview, setPreview] = useState<RepoLessonPreview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const destination = preview ?? offer;

  async function send(request: RepoLessonRequest) {
    if (repoLesson === undefined || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await repoLesson(request);
      switch (result.kind) {
        case "lesson-preview":
          setPreview(result);
          break;
        case "lesson-applied":
        case "lesson-dismissed":
          onAnswered?.(offer.offerId);
          break;
        case "lesson-refused":
          setError(result.reason);
          setPreview(undefined);
          break;
      }
    } catch {
      setError("The repository lesson request failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <OctantApprovalCard
      label="Review repository lesson"
      kind="proposal"
      summary={`Add to ${destination.path} › ${destination.section}`}
      {...(destination.branch === undefined ? {} : { detail: `Branch ${destination.branch}` })}
      error={error ?? refused}
      context={
        <>
          <p>{destination.reading}</p>
          {offer.rule === undefined ? <p>Couldn’t suggest a rule. Write one yourself.</p> : null}
          <label>
            Repository rule
            <OctantInput
              value={rule}
              onChange={(event) => {
                setRule(event.target.value);
                setPreview(undefined);
                setError(undefined);
              }}
              maxLength={MAX_REPO_LESSON_RULE}
              disabled={busy}
            />
          </label>
          {preview === undefined ? null : (
            <pre aria-label="Instruction file diff" className="repo-lesson-diff">
              {preview.diff}
            </pre>
          )}
        </>
      }
      actions={
        // Before a diff is seen, previewing it is the step forward; once one
        // is, applying it is. Either is the answer that proceeds. Each has its own
        // key, so the press that asked for the diff cannot stand on Apply.
        <>
          <AskAnswer
            disabled={busy}
            onClick={() => void send({ kind: "dismiss", offerId: offer.offerId })}
            tone="way-out"
          >
            Dismiss
          </AskAnswer>
          {preview === undefined ? (
            <AskAnswer
              disabled={busy || rule.trim() === ""}
              key="preview"
              onClick={() => void send({ kind: "preview", offerId: offer.offerId, rule })}
              tone="proceed"
            >
              Preview changes
            </AskAnswer>
          ) : (
            <AskAnswer
              disabled={busy}
              key="apply"
              onClick={() =>
                void send({ kind: "apply", offerId: offer.offerId, previewId: preview.previewId })
              }
              tone="proceed"
            >
              Apply
            </AskAnswer>
          )}
        </>
      }
    />
  );
}

export const RepoLessonOfferCard = strictOfferCard(decodeRepoLessonOffer, RepoLessonCard);
