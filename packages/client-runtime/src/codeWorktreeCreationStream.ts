import {
  CodeWorktreeCreationFrame,
  decodeHostAnswer,
  type CodeThreadId,
  type CodeWorktreeCreationProgress,
} from "@octant/contracts";
import { iterateNdjsonLines } from "./ndjsonStream";

export default async function readWorktreeCreation(
  response: Response,
  threadId: CodeThreadId,
  progress: (progress: CodeWorktreeCreationProgress) => void,
  maxLineBytes: number,
) {
  if (response.body === null) throw new Error("Missing worktree creation stream");
  const decodeFrame = decodeHostAnswer(CodeWorktreeCreationFrame);
  for await (const line of iterateNdjsonLines(response.body, {
    maxLineBytes,
    onLineTooLarge: () => new Error("Worktree frame is too large"),
    includeTrailing: false,
  })) {
    const frame = decodeFrame(JSON.parse(line));
    if (frame.kind === "failure") return frame;
    if (frame.kind === "result") {
      if (String(frame.result.thread.id) !== String(threadId))
        throw new Error("Worktree thread mismatch");
      return frame;
    }
    progress(frame.progress);
  }
  throw new Error("Worktree creation stream ended before its result");
}
