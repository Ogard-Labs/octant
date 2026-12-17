// A dense stream should refresh the workspace at most every 50 ms. When
// the host has already spaced the bursts, a zero-delay timer still gathers
// frames from the same read without adding a second full wait.
const STREAM_REPLY_BEAT_MS = 50;

export function replyBeatDelay(lastCommit: number | undefined): number {
  return lastCommit === undefined
    ? 0
    : Math.max(0, STREAM_REPLY_BEAT_MS - (performance.now() - lastCommit));
}
