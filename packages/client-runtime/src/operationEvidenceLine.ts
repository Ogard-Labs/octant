import { decodeHostAnswer } from "@octant/contracts";
import {
  CodeOperationEvent,
  CodeOperationEventFrame,
} from "@octant/contracts/code-operation-events";
import { SchemaAST } from "effect";

// Read on first use.
let knownOperationEventKinds: ReadonlySet<string> | undefined;

function literalKinds(ast: SchemaAST.AST): ReadonlyArray<string> {
  if (SchemaAST.isUnion(ast)) return ast.types.flatMap(literalKinds);
  if (!SchemaAST.isObjects(ast)) return [];
  const kind = ast.propertySignatures.find((property) => property.name === "kind")?.type;
  return kind !== undefined && SchemaAST.isLiteral(kind) && typeof kind.literal === "string"
    ? [kind.literal]
    : [];
}

function eventKindOf(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("event" in value)) return undefined;
  const event = value.event;
  return typeof event === "object" && event !== null && "kind" in event ? event.kind : undefined;
}

/**
 * One line of a Code operation's evidence, or undefined for a frame whose
 * event kind this build does not know: a newer host journals kinds an older
 * app predates, and an app that refused the whole read on one could never
 * reconcile a create retry. A kind this build knows is still decoded strictly.
 */
export function decodeOperationEvidenceLine(line: unknown): CodeOperationEventFrame | undefined {
  try {
    return decodeHostAnswer(CodeOperationEventFrame)(line);
  } catch (cause) {
    const kind = eventKindOf(line);
    knownOperationEventKinds ??= new Set(literalKinds(CodeOperationEvent.ast));
    if (typeof kind === "string" && !knownOperationEventKinds.has(kind)) return undefined;
    throw cause;
  }
}
