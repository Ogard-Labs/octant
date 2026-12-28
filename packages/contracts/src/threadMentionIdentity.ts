import { Schema } from "effect";

/**
 * Mentions travel in send commands and in their own resolution protocol.
 * Keep the token and bound here so neither protocol needs to load the other.
 *
 * The token can come from an older client. Accept its bounded opaque spelling
 * and let the host resolve it to an accessible thread. Reject paths and URL
 * schemes so a mention cannot carry a host path or an authority URL.
 */
export const MentionableThreadId = Schema.Trimmed.pipe(
  Schema.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(128),
    Schema.makeFilter((value) => !/[\\/]/.test(value) && !/^(file|https?):/i.test(value)),
  ),
  Schema.brand("MentionableThreadId"),
);
export type MentionableThreadId = typeof MentionableThreadId.Type;

/** Maximum `#thread` chips one turn may carry. */
export const MAX_THREAD_MENTIONS_PER_TURN = 4;

/**
 * The threads a turn's message mentioned, in the order its text shows them.
 * A command names them so the host can resolve each one; the turn keeps the
 * ids so a reader can show which thread a `#[Title]` in the text stands for.
 * Ids only: the turn records no title, transcript or authority of theirs, and
 * a reader that cannot list a thread learns nothing of it from its id.
 */
export const ThreadMentionIds = Schema.Array(MentionableThreadId).check(
  Schema.isMaxLength(MAX_THREAD_MENTIONS_PER_TURN),
);
