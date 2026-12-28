import { Schema } from "effect";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { encodeThreadCommand, threadWireKind } from "./threadProtocol";

/** Installed clients see the released literal in the published schema.
 * Once decoded, every handler sees the current operation identifier. */
export function threadCommandKind<const K extends string>(kind: K) {
  return Schema.Literal(threadWireKind(kind)).transform(kind);
}

/** A local caller can submit an already constructed command to the same
 * validation as the HTTP route. Keep all defaults and strict field checks. */
export function threadCommandDecoder<S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
  encode: (value: unknown) => unknown = encodeThreadCommand,
): (value: unknown) => S["Type"] {
  const decode = Schema.decodeUnknownSync(schema, STRICT_DECODE_OPTIONS);
  return (value) => decode(encode(value));
}
