/**
 * How far the host's own person has read one thread, as a journal position,
 * and whether they asked to see it as unread again. Pure: the host journals it
 * and each client folds it into its own cursor.
 */
export interface ThreadReadState {
  readonly readThrough: number;
  readonly markedUnread: boolean;
}

export const NO_THREAD_READ: ThreadReadState = { readThrough: 0, markedUnread: false };

/**
 * A read moves the position forward only, and always clears a Mark unread: a
 * person who opens a thread has read it, even when its position was already
 * past that sequence.
 */
export function applyThreadReadThrough(
  state: ThreadReadState,
  sequence: number,
): ThreadReadState | "unchanged" {
  if (sequence <= state.readThrough && !state.markedUnread) return "unchanged";
  return { readThrough: Math.max(state.readThrough, sequence), markedUnread: false };
}

export function applyThreadMarkedUnread(state: ThreadReadState): ThreadReadState | "unchanged" {
  if (state.markedUnread) return "unchanged";
  return { readThrough: state.readThrough, markedUnread: true };
}

/**
 * Whether a thread reads unread. With a host that shares read state the host's
 * flag is authoritative and the thread counts as read when either the host or
 * this device read it, so nothing turns unread on upgrade. Without one, this
 * device's own store decides, as it did before hosts shared read state.
 * `pendingMarkedUnread` bridges the moment between sending a Mark unread and
 * the host's rows reporting it.
 */
export function threadReadsUnread(input: {
  readonly lastSequence: number | undefined;
  readonly local: ThreadReadState;
  readonly host?: ThreadReadState | undefined;
  readonly pendingMarkedUnread?: boolean | undefined;
}): boolean {
  const { lastSequence, local, host } = input;
  if (lastSequence === undefined) return false;
  if (host === undefined) return local.markedUnread || lastSequence > local.readThrough;
  return (
    host.markedUnread ||
    input.pendingMarkedUnread === true ||
    lastSequence > Math.max(local.readThrough, host.readThrough)
  );
}
