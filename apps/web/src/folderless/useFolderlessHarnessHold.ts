import type {
  FolderlessProviderFallback,
  ThreadWithoutFolder,
} from "@octant/contracts/folderless-threads";
import type {
  ProviderInstance,
  ProviderModelId,
  ProviderObservedState,
  ProviderRegistrySnapshot,
} from "@octant/contracts/providers";
import { folderlessHarnessStanding } from "@octant/domain/folderless-stand-in-policy";
import {
  octantHarnessOffMessage,
  octantHarnessOffPoolMessage,
  octantHarnessStandInMessage,
} from "@octant/domain/octant-harness-policy";
import { useContext, useMemo } from "react";
import type { ComposerNoticeItem } from "../composer/ComposerNotice";
import { OctantHarnessOffContext } from "../providers/octantHarnessOff";
import { useHarnessReadAgain } from "../providers/useThreadHarnessOff";

export interface FolderlessHarnessHold {
  /** Why Send is held. Undefined where a message may go. */
  readonly reason?: string;
  /** The model that answers while the one the thread shows waits. */
  readonly standIn?: {
    readonly instance: ProviderInstance | undefined;
    readonly observation: ProviderObservedState | undefined;
    readonly modelId: ProviderModelId;
  };
  /** Tells the person which model that is, before they send anything to it. */
  readonly notices: ReadonlyArray<ComposerNoticeItem>;
}

/**
 * What Octant Harness being off means for this conversation. Its message is
 * held only where the host would refuse it for that. Where the thread's pool
 * or Chat's fallback has a model that answers, Send stays open.
 */
export function useFolderlessHarnessHold(input: {
  readonly thread: ThreadWithoutFolder;
  /** Whether the conversation takes messages at all. */
  readonly open: boolean;
  readonly snapshot: ProviderRegistrySnapshot | undefined;
  readonly providerFallback: FolderlessProviderFallback | undefined;
  readonly webSearchReady: boolean;
}): FolderlessHarnessHold {
  const { thread, open, snapshot, providerFallback, webSearchReady } = input;
  const { accounts, computer } = useContext(OctantHarnessOffContext);
  const accountWaits = accounts.has(String(thread.providerInstanceId));
  const hold = useMemo<FolderlessHarnessHold>(() => {
    const standing = folderlessHarnessStanding({
      snapshot,
      thread,
      providerFallback,
      webSearchReady,
      accountWaits,
    });
    if (standing.kind === "unaffected") return { notices: [] };
    if (standing.kind === "held") {
      const message =
        standing.by === "pool" ? octantHarnessOffPoolMessage : octantHarnessOffMessage;
      return { reason: message(computer), notices: [] };
    }
    const { providerInstanceId, modelId } = standing.standIn;
    const instance = snapshot?.instances.find(
      (entry) => String(entry.id) === String(providerInstanceId),
    );
    const observation = snapshot?.observedStates.find(
      (entry) => String(entry.instanceId) === String(providerInstanceId),
    );
    const model = observation?.models.find((entry) => String(entry.id) === String(modelId));
    const text = octantHarnessStandInMessage(
      {
        model: model?.displayName ?? String(modelId),
        account: instance?.displayName ?? "another provider",
      },
      computer,
    );
    return {
      standIn: { instance, observation, modelId },
      notices: open ? [{ key: "octant-harness-off", tone: "neutral", text }] : [],
    };
  }, [accountWaits, computer, open, providerFallback, snapshot, thread, webSearchReady]);
  useHarnessReadAgain(open && (accountWaits || hold.reason !== undefined));
  return hold;
}
