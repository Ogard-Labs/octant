import { useState } from "react";
import {
  decodeRepoLessonOffer,
  MAX_REPO_LESSON_RULE,
  type RepoLessonOffer,
  type RepoLessonPreview,
  type RepoLessonRequest,
} from "@octant/contracts";
import { OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { Pencil } from "../ui/icons";
import { strictOfferCard, type OfferCardProps } from "./strictOfferCard";

function RepoLessonCard({ offer, repoLesson, onAnswered }: OfferCardProps<RepoLessonOffer>) {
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
      icon={Pencil}
      summary={`Add to ${destination.path} › ${destination.section}`}
      detail={destination.branch === undefined ? undefined : `Branch ${destination.branch}`}
      error={error}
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
        <>
          <OctantButton
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => void send({ kind: "dismiss", offerId: offer.offerId })}
          >
            Dismiss
          </OctantButton>
          {preview === undefined ? (
            <OctantButton
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy || rule.trim() === ""}
              onClick={() => void send({ kind: "preview", offerId: offer.offerId, rule })}
            >
              Preview changes
            </OctantButton>
          ) : (
            <OctantButton
              type="button"
              size="sm"
              disabled={busy}
              onClick={() =>
                void send({ kind: "apply", offerId: offer.offerId, previewId: preview.previewId })
              }
            >
              Apply
            </OctantButton>
          )}
        </>
      }
    />
  );
}

export const RepoLessonOfferCard = strictOfferCard(decodeRepoLessonOffer, RepoLessonCard);
