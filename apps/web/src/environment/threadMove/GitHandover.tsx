import { useState, type ReactNode } from "react";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantCheckbox } from "../../ui/base/OctantCheckbox";
import { OctantTextarea } from "../../ui/base/OctantTextarea";
import type { PersonalMoveControl } from "./usePersonalMove";

export default function GitHandover({
  transfer,
  target,
  back,
}: {
  readonly transfer: PersonalMoveControl;
  readonly target: { readonly destination: string; readonly name: string };
  readonly back: ReactNode;
}) {
  const { busy, run, result } = transfer;
  const [draft, setDraft] = useState<string>();
  const [published, setPublished] =
    useState<Extract<Parameters<PersonalMoveControl["run"]>[0], { kind: "publish-handover" }>>();
  const { destination, name } = target;
  const preview =
    result?.status === "handover-review" && result.destination === destination ? result : undefined;
  if (result?.status === "handover-saved") {
    return (
      <>
        <strong>{result.pushed ? "Branch published" : "Branch saved locally"}</strong>
        <bdi>{result.branch}</bdi>
        <span>
          {result.notified
            ? "A handover is waiting on " + name + "."
            : result.pushed
              ? "The notice to " + name + " was not confirmed."
              : "The push was not confirmed. Your work is still here. Check origin and retry the same handover."}
        </span>
        <div className="environment-move__actions">
          {back}
          {!result.notified && published && (
            <OctantButton disabled={busy} size="sm" onClick={() => void run(published)}>
              {result.pushed ? "Retry notice" : "Retry push"}
            </OctantButton>
          )}
        </div>
      </>
    );
  }
  if (!preview && draft === undefined)
    return (
      <div className="environment-move__actions">
        {back}
        <OctantButton size="sm" variant="secondary" disabled={busy} onClick={() => setDraft("")}>
          Hand over with Git…
        </OctantButton>
      </div>
    );
  const note = preview?.note ?? draft?.trim() ?? "";
  const selected = preview?.selectedUntracked ?? [];
  const review = (paths: readonly string[]) =>
    void run({ kind: "preview-handover", destination, note, selectedUntracked: paths });
  return (
    <>
      <strong>Git handover for {name}</strong>
      <span>
        Start a separate thread from a branch and note. The original stays here with its history.
        Anyone with repository access can read the commit and note.
      </span>
      {preview ? (
        <>
          <span>New branch on {preview.origin}</span>
          <bdi>{preview.branch}</bdi>
          <span>
            From {preview.head.slice(0, 12)} · {preview.paths.length}{" "}
            {preview.paths.length === 1 ? "changed file" : "changed files"}
          </span>
          {preview.paths.map((path) => (
            <bdi key={path}>{path}</bdi>
          ))}
          {preview.untracked.length > 0 && <span>Include new files</span>}
          {preview.untracked.map((path) => (
            <label className="move-thread__title" key={path}>
              <OctantCheckbox
                disabled={busy}
                checked={selected.includes(path)}
                onChange={(event) =>
                  review(
                    preview.untracked.filter((p) =>
                      p === path ? event.target.checked : selected.includes(p),
                    ),
                  )
                }
              />
              <bdi>{path}</bdi>
            </label>
          ))}
          <span>
            Only final working versions go into the commit. Ignored and unchecked files stay here.
            {preview.excluded > 0 &&
              " Additional files excluded by safety checks · " + preview.excluded}
          </span>
          <span className="whitespace-pre-wrap">{note}</span>
        </>
      ) : (
        <OctantTextarea
          aria-label="Handover note"
          disabled={busy}
          maxLength={4096}
          rows={4}
          placeholder="What’s done and what comes next?"
          value={draft ?? ""}
          onChange={(event) => setDraft(event.target.value)}
        />
      )}
      <div className="environment-move__actions">
        {back}
        {preview ? (
          <OctantButton
            size="sm"
            disabled={busy}
            onClick={() => {
              const command = {
                kind: "publish-handover" as const,
                destination,
                note,
                selectedUntracked: selected,
                review: preview.review,
              };
              setPublished(command);
              void run(command);
            }}
          >
            {busy ? "Working…" : "Commit and push"}
          </OctantButton>
        ) : (
          <OctantButton size="sm" disabled={busy || !note} onClick={() => review([])}>
            Review handover
          </OctantButton>
        )}
      </div>
    </>
  );
}
