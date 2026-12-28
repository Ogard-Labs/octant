import { Schema } from "effect";
import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

/** One identity for a conversation, regardless of the resources it can use. */
export const ThreadId = GuidString.pipe(Schema.brand("ThreadId"));
export type ThreadId = typeof ThreadId.Type;
export const decodeThreadId = Schema.decodeUnknownSync(ThreadId, STRICT_DECODE_OPTIONS);
