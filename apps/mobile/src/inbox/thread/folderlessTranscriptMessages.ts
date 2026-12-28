import { mobileChatMessages, type MobileChatMessage } from "@octant/client-runtime";
import type {
  FolderlessAttempt,
  FolderlessContentId,
  FolderlessThreadView,
} from "@octant/contracts";
import { withoutFollowUpBlocks } from "@octant/domain/folderless-message-parts";
import { isLiveFolderlessAttempt } from "./turnActivity";
import { t } from "../../language/translate";

interface TranscriptMessage extends MobileChatMessage {
  readonly reply?: {
    readonly refs: FolderlessAttempt["responseRefs"];
    readonly body: string;
  };
}

/** A provider can store each text delta separately. Keep the first row stable as
 * the reply grows, and leave the host's content bodies and digests untouched. */
export function folderlessTranscriptMessages(
  view: FolderlessThreadView,
): ReadonlyArray<TranscriptMessage> {
  const messages = mobileChatMessages(view);
  const byId = new Map(messages.map((message) => [message.content.contentId, message]));
  const rows = new Map<FolderlessContentId, TranscriptMessage>(byId);
  for (const turn of view.turns) {
    for (const attempt of turn.attempts) {
      const refs = attempt.responseRefs;
      if (refs.length === 0) continue;
      const fragments = refs.map((ref) => byId.get(ref.contentId));
      const first = fragments.find((item) => item?.content.role === "assistant");
      if (!first) continue;
      const complete = fragments.every(
        (item, index) =>
          item?.content.role === "assistant" && item.content.digest === refs[index]?.digest,
      );
      const raw = complete
        ? fragments.map((item) => item?.content.body).join("")
        : t("Reply unavailable.");
      const body = withoutFollowUpBlocks(raw, { streaming: isLiveFolderlessAttempt(attempt) });
      // The host derives parts per fragment. They describe the displayed text
      // only when a single body arrived intact, with no hidden follow-up block.
      if (complete && refs.length === 1 && body === raw) continue;
      for (const item of fragments) {
        if (item?.content.role === "assistant" && item !== first)
          rows.delete(item.content.contentId);
      }
      const targets = fragments.at(-1)?.targets;
      rows.set(first.content.contentId, {
        content: first.content,
        reply: { refs, body: body === raw ? body : body.trimEnd() },
        ...(targets === undefined ? {} : { targets }),
      });
    }
  }
  return [...rows.values()];
}
