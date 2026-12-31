import { useState } from "react";
import type { PersonalMoveResult } from "@octant/contracts/thread-move-requests";
import { OctantAlert } from "../../../ui/base/OctantAlert";
import { OctantButton } from "../../../ui/base/OctantButton";
import { useTimestampFormat } from "../../../theme/ThemeSettingsProvider";
import { formatClockTime } from "../../../theme/timestampFormat";
import type { HomeReadSources } from "./sources";

type Checkpoint = Extract<PersonalMoveResult, { status: "checkpoints" }>["items"][number];

export default function ContinueCheckpoint({
  item,
  source,
  done,
}: {
  readonly item: Checkpoint;
  readonly source: NonNullable<HomeReadSources["gitHandovers"]>;
  readonly done: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const time = formatClockTime(
    item.takenAt,
    { hour: "2-digit", minute: "2-digit" },
    useTimestampFormat(),
  );
  async function start() {
    if (pending) return;
    setPending(true);
    setError("");
    const result = await source
      .send({ kind: "continue-checkpoint", moveId: item.moveId }, new AbortController().signal)
      .catch(() => undefined);
    setPending(false);
    if (result?.status === "checkpoint-started" && result.mode === item.mode) {
      done();
      source.open(result.threadId, {
        mode: result.mode,
        title: item.title,
        projectId: result.projectId,
      });
    } else
      setError(
        result?.status === "refused"
          ? result.message
          : "Couldn’t confirm the checkpoint. Retry to check the same thread.",
      );
  }
  return (
    <>
      <OctantButton size="sm" variant="secondary" disabled={pending} onClick={() => void start()}>
        {pending ? "Checking…" : "Continue from checkpoint (" + time + ")"}
      </OctantButton>
      {error && (
        <OctantAlert layout="row" tone="warning">
          {error}
        </OctantAlert>
      )}
    </>
  );
}
