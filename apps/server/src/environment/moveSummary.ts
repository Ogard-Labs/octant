import type { ThreadExportBundle } from "@octant/contracts/thread-export";
import type { MovedConversation, PersonalMoveRecord } from "@octant/contracts/thread-move-requests";
import { buildHandoverSummaryPrompt } from "@octant/domain";
import type { ThreadHandOffProviderPort } from "../threadHandOffService";
import { safeMoveText } from "./moveNote";

export interface MoveSummary {
  readonly status: NonNullable<NonNullable<PersonalMoveRecord["note"]>["summary"]>;
  readonly text?: string;
}

// The provider port runs a fresh, tool-free Plan session. Bound the wait even
// when a driver is slow to acknowledge interruption. Never retry a billed call.
export async function summarizeMove(
  provider: ThreadHandOffProviderPort,
  bundle: ThreadExportBundle,
  turns: MovedConversation["turns"],
  sourceName: string,
  timeoutMs = 120_000,
): Promise<MoveSummary> {
  const prompt = safeMoveText(
    buildHandoverSummaryPrompt(bundle, { kind: "move", turns }),
    sourceName,
  );
  if (!prompt) return { status: "unavailable" };
  const { providerInstanceId, modelId, mode, threadId } = bundle.provenance;
  if (provider.modelRule(String(threadId), { providerInstanceId, modelId }) !== undefined)
    return { status: "unavailable" };
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => {
        resolve(undefined);
        controller.abort();
      }, timeoutMs);
    });
    const reply = await Promise.race([
      provider.complete({
        providerInstanceId,
        modelId,
        mode,
        threadId,
        prompt,
        signal: controller.signal,
      }),
      deadline,
    ]);
    if (reply === undefined) return { status: "timed-out" };
    const safe = safeMoveText(reply, sourceName);
    if (!safe) return { status: "failed" };
    // Streaming decode discards a partial final character at the byte boundary.
    const text = new TextDecoder()
      .decode(Buffer.from(safe).subarray(0, 8192), { stream: true })
      .trim();
    return text && safeMoveText(text, sourceName) === text
      ? { status: "added", text }
      : { status: "failed" };
  } catch {
    return { status: controller.signal.aborted ? "timed-out" : "failed" };
  } finally {
    clearTimeout(timer);
  }
}
