import { Schema, SchemaTransformation } from "effect";

const oldRowPrefixes = [
  ["chat:", "thread.text:"],
  ["chat-attempt:", "thread.text.attempt:"],
  ["work:", "thread.folder:"],
  ["code:", "thread.checkout:"],
] as const;

const previousRows = new Map([
  ["chat-head", "thread.text.head"],
  ["chat-trailing", "thread.text.trailing"],
  ["chat-empty", "thread.text.empty"],
  ["work-empty", "thread.folder.empty"],
  ["code-empty", "thread.checkout.empty"],
]);

/** Only row anchors change. The paired host identity and the route used
 * to check whether a visit may be saved must still match the host. */
export const SavedTranscriptRowKey = Schema.String.pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transform({
      decode: (key) => {
        for (const [before, after] of oldRowPrefixes) {
          if (key.startsWith(before)) return after + key.slice(before.length);
        }
        return previousRows.get(key) ?? key;
      },
      encode: (key) => key,
    }),
  ),
);
