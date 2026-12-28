import {
  decodeHostAnswer,
  FollowUpNextMessage,
  NativeHarnessTurnId,
  ThreadRoute,
  ThreadFollowUpSuggestions,
} from "@octant/contracts";
import { Schema } from "effect";
import type { MobileRemoteTransport } from "./mobileInboxClient";

const decodeNextMessages = decodeHostAnswer(
  Schema.Struct({
    mode: ThreadRoute,
    threadId: ThreadFollowUpSuggestions.fields.threadId,
    prediction: Schema.NullOr(
      Schema.Struct({
        turnId: NativeHarnessTurnId,
        messages: Schema.Array(
          FollowUpNextMessage.check(Schema.isPattern(/^[^\r\n\u2028\u2029]+$/)),
        ).check(Schema.isMinLength(1), Schema.isMaxLength(3)),
      }),
    ),
  }),
);

/** The latest reply's existing predictions, in the order the computer offers them. */
export async function readMobileNextMessages(
  transport: MobileRemoteTransport,
  mode: ThreadRoute,
  threadId: string,
  signal?: AbortSignal,
): Promise<{ readonly turnId: string; readonly messages: ReadonlyArray<string> } | undefined> {
  try {
    const response = await transport.authenticatedFetch({
      method: "GET",
      path: "/api/thread-next-messages",
      query: `?mode=${mode}&threadId=${encodeURIComponent(threadId)}`,
      ...(signal === undefined ? {} : { signal }),
    });
    if (!response.ok) return undefined;
    const answer = decodeNextMessages(await response.json());
    if (signal?.aborted || answer.mode !== mode || answer.threadId !== threadId) return undefined;
    return answer.prediction ?? undefined;
  } catch {
    // A disconnected phone or an older host leaves the composer empty.
    return undefined;
  }
}
