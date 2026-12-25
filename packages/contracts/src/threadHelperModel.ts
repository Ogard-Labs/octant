import { Schema } from "effect";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ProviderInstanceId, ProviderModelId } from "./providers";

/**
 * One thread's own answer to which model its helpers run on, for a helper
 * started with no named model. The person sets it on a Chat, Work or Code
 * thread they start; absent on the thread means the thread follows Settings.
 * It is read only while Settings' per-thread switch is on, and never on a
 * coordinator or a worker, whose helpers follow model roles.
 *
 * `thread-model` keeps a helper on the thread's own provider, model and
 * options, also after the thread's model changes. `model-roles` routes it by
 * the role for its job. `model` names one provider account, one model and a
 * reasoning level, as a role's candidate holds; a helper it cannot run is
 * refused, and nothing falls back to another model.
 */
export const ThreadHelperModel = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("thread-model") }),
  Schema.Struct({ kind: Schema.Literal("model-roles") }),
  Schema.Struct({
    kind: Schema.Literal("model"),
    providerInstanceId: ProviderInstanceId,
    modelId: ProviderModelId,
    reasoning: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128))),
  }),
]);
export type ThreadHelperModel = typeof ThreadHelperModel.Type;

export const decodeThreadHelperModel = Schema.decodeUnknownSync(
  ThreadHelperModel,
  STRICT_DECODE_OPTIONS,
);
