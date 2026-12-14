import type { PersonalMoveResult } from "@octant/contracts/thread-move-requests";
import { formatBytes } from "../../ui/formatBytes";

type Preview = Extract<PersonalMoveResult, { status: "preview" }>;

export function MoveContentReview({ result }: { readonly result: Preview }) {
  const { projectChoice, work, code, turns, bytes } = result;
  const changes = code && result.workingChanges;
  return (
    <>
      {projectChoice ? <span>Project ID · {projectChoice.projectId.slice(0, 8)}</span> : null}
      {work ? (
        <span>
          {work.project.name} · Work · Strict on · {work.source.plan ? "Plan" : "Ask first"}. Files
          stay here. The next message includes up to 12,000 characters of recent history.
        </span>
      ) : null}
      {code ? (
        <span>
          {code.project.name} · {code.checkout.branch} at {code.checkout.head.slice(0, 8)}. A new
          worktree starts there with Strict on and{" "}
          {code.checkout.plan ? "Plan" : "approval required"}.{" "}
          {changes?.length ? null : "Files stay here. "}
          The next message includes up to 12,000 characters of recent history.
        </span>
      ) : null}
      {changes?.length ? (
        <>
          <span>
            Octant copies these tracked changes to {result.name}. The original checkout and ignored
            files stay here.
          </span>
          <ul aria-label="Tracked changes" className="move-thread__list">
            {changes.map(({ path, staged, unstaged, deleted }) => (
              <li key={path}>
                <bdi className="whitespace-pre-wrap">{path}</bdi>
                {staged ? (deleted && !unstaged ? " · Staged deletion" : " · Staged edit") : null}
                {unstaged ? (deleted ? " · Unstaged deletion" : " · Unstaged edit") : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <span>
        {turns} {turns === 1 ? "turn" : "turns"} ·{" "}
        {bytes >= 1024 * 1024
          ? formatBytes(bytes) + " to transfer"
          : bytes.toLocaleString() + (changes?.length ? " bytes total" : " bytes of text")}
      </span>
      {result.estimatedDestinationBytes !== undefined && (
        <span>
          Estimated space on {result.name} · {formatBytes(result.estimatedDestinationBytes)}
        </span>
      )}
    </>
  );
}
