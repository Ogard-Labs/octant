import { useState } from "react";
import type { PersonalMoveResult } from "@octant/contracts/thread-move-requests";
import { OctantAlert } from "../../../ui/base/OctantAlert";
import { OctantConfirmDialog } from "../../../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../../../ui/base/OctantDialogPresence";
import { OctantButton } from "../../../ui/base/OctantButton";
import { OctantSelectField } from "../../../ui/base/OctantSelect";
import type { HomeBoardSources } from "./sources";

type Notice = Extract<PersonalMoveResult, { status: "handovers" }>["items"][number];
export default function ContinueHandover({
  notice,
  source,
  done,
}: {
  readonly notice: Notice;
  readonly source: NonNullable<HomeBoardSources["gitHandovers"]>;
  readonly done: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const { from, branch, projects, handoverId } = notice;
  const project = projects.find((p) => p.projectId + "@" + p.bindingRevisionId === choice);
  async function start() {
    if (pending || !project) return;
    setPending(true);
    setError("");
    const { projectId, bindingRevisionId } = project;
    const result = await source
      .send(
        { kind: "continue-handover", handoverId, projectChoice: { projectId, bindingRevisionId } },
        new AbortController().signal,
      )
      .catch(() => undefined);
    setPending(false);
    if (result?.status === "handover-started") done(result.threadId);
    else
      setError(
        result?.status === "refused"
          ? result.message
          : "Couldn’t confirm the handover. Retry to check the same thread.",
      );
  }
  return (
    <>
      <OctantButton
        size="sm"
        variant="outline"
        aria-label={"Continue Git handover from " + from}
        onClick={() => {
          setOpen(true);
          setChoice("");
          setError("");
        }}
      >
        Continue…
      </OctantButton>
      <OctantDialogPresence>
        {open ? (
          <OctantConfirmDialog
            title="Continue Git handover"
            pending={pending}
            onCancel={() => setOpen(false)}
            confirmLabel={pending ? "Fetching…" : "Fetch and continue"}
            confirmDisabled={!project}
            onConfirm={() => void start()}
            details={
              <>
                <OctantSelectField
                  aria-label="Matching Project"
                  placeholder="Choose a Project"
                  value={choice}
                  disabled={pending}
                  options={projects.map((p) => ({
                    id: p.projectId + "@" + p.bindingRevisionId,
                    label: p.name + " · " + p.projectId.slice(0, 8),
                  }))}
                  onValueChange={setChoice}
                />
                {error && (
                  <OctantAlert layout="row" tone="warning">
                    {error}
                  </OctantAlert>
                )}
              </>
            }
          >
            From {from} · {branch} on {notice.repository}. Fetch the reviewed commit into a new
            worktree. The thread waits for your first message.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
    </>
  );
}
