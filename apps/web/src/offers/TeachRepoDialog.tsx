import type { ServiceOfferClient } from "@octant/client-runtime/service-offer-client";
import {
  MAX_REPO_LESSON_CORRECTION,
  MAX_REPO_LESSON_EXCERPT,
  type RepoLessonOffer,
} from "@octant/contracts";
import { useId, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantTextarea } from "../ui/base/OctantTextarea";

export function TeachRepoDialog(
  props: Pick<RepoLessonOffer, "threadKind" | "scopeId"> & {
    readonly client: NonNullable<ServiceOfferClient["repoLesson"]>;
    readonly excerpt: string;
    readonly onClose: () => void;
  },
) {
  const [correction, setCorrection] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const titleId = useId();

  async function propose() {
    if (busy || correction.trim() === "") return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await props.client({
        kind: "teach",
        threadKind: props.threadKind,
        scopeId: props.scopeId,
        correction: correction.trim(),
        excerpt: props.excerpt.trim().slice(0, MAX_REPO_LESSON_EXCERPT).trimEnd(),
      });
      if (result.kind === "lesson-proposed") props.onClose();
      else if (result.kind === "lesson-refused") setError(result.reason);
    } catch {
      setError("The repository lesson could not be proposed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <OctantDialog
      label="Teach the repo"
      labelledBy={titleId}
      open
      onClose={() => !busy && props.onClose()}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void propose();
        }}
      >
        <h2 id={titleId} className="octant-dialog__title">
          Teach the repo
        </h2>
        <label>
          What should the agent do differently next time?
          <OctantTextarea
            value={correction}
            onChange={(event) => setCorrection(event.target.value)}
            maxLength={MAX_REPO_LESSON_CORRECTION}
            rows={3}
            disabled={busy}
          />
        </label>
        {error === undefined ? null : <OctantAlert tone="danger">{error}</OctantAlert>}
        <div className="octant-dialog__actions">
          <OctantButton type="button" variant="outline" disabled={busy} onClick={props.onClose}>
            Cancel
          </OctantButton>
          <OctantButton type="submit" disabled={busy || correction.trim() === ""}>
            {busy ? "Proposing…" : "Propose rule"}
          </OctantButton>
        </div>
      </form>
    </OctantDialog>
  );
}
