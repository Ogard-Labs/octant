import { readableModelId } from "../providers/providerModelLabel";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";

type EngineFacts = Pick<ChatThreadNavigationItem, "modelId" | "provider">;

/**
 * The model a thread runs, without its provider's name in front: a row or card
 * has no model catalogue to ask, so it reads the id the way the composer does
 * for a model no catalogue described.
 */
export function threadModelName(thread: EngineFacts): string | undefined {
  if (thread.modelId === undefined) return undefined;
  const providerName = thread.provider?.displayName;
  const readable = readableModelId(thread.modelId);
  return providerName !== undefined && readable.startsWith(`${providerName} `)
    ? readable.slice(providerName.length + 1)
    : readable;
}

/**
 * The model a thread runs, named as the composer names a model its catalogue
 * does not describe ("Atlas Large", "Claude Opus 5.5"), or the provider's name
 * when no model is known. The provider's glyph stands before it. "Atlas ·
 * Large" split one model's name in two and named it unlike the composer.
 */
export function threadEngine(thread: EngineFacts): string | undefined {
  const model = thread.modelId === undefined ? "" : readableModelId(thread.modelId);
  if (model !== "") return model;
  const provider = thread.provider?.displayName;
  return provider === undefined || provider === "" ? undefined : provider;
}
