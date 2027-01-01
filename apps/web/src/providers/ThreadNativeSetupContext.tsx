import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import {
  type KeyProviderDriverKinds,
  type ProjectId,
  type ProjectSummary,
  type ProviderInstanceId,
  type ProviderInstance,
  type ProviderModel,
  type ProviderMention,
  type ProviderSlashCommand,
  type ThreadNativeSetupChoice,
  type ThreadNativeSetupRequest,
  type ThreadProjectCode,
} from "@octant/contracts";
import { createContext, useContext, useState, type ReactNode } from "react";
import type { ReadAgentMentions } from "@octant/client-runtime/agent-mentions";
import type { ChosenDestination } from "../composer/agentMenu";

/** What the control needs from the host: the choice per thread, and the accounts that can have one. */
export interface ThreadNativeSetupServices {
  readonly readAgentMentions?: ReadAgentMentions | undefined;
  readonly instances: ReadonlyArray<
    Pick<ProviderInstance, "id" | "driverKind"> & { readonly displayName?: string }
  >;
  readonly read: (threadId: string) => Promise<ThreadNativeSetupChoice>;
  readonly change: (
    threadId: string,
    providerInstanceId: ProviderInstanceId,
    choice: ThreadNativeSetupChoice,
  ) => Promise<ThreadNativeSetupChoice>;
  /** Whether a folder or checkout thread's Project holds its provider's own Project code, and its trust. */
  readonly readProjectCode?: (
    threadId: string,
    mode: FolderBoundRoute,
  ) => Promise<ThreadProjectCode>;
  /** Additional models that belong only to the thread or draft's folder. */
  readonly readModels?: (
    request: Extract<ThreadNativeSetupRequest, { kind: "mentions" | "draft-mentions" }>,
  ) => Promise<ReadonlyArray<ProviderModel>>;
  /** Provider skills and plugins available for a folder or checkout thread or draft in its bound folder. */
  readonly readMentions?: (
    request: Extract<ThreadNativeSetupRequest, { kind: "mentions" | "draft-mentions" }>,
  ) => Promise<ReadonlyArray<ProviderMention>>;
  /** Provider skills, plugins, and Project-scoped slash commands for a folder or checkout thread or draft. */
  readonly readProviderMentionsAndCommands?: (
    request: Extract<ThreadNativeSetupRequest, { kind: "mentions" | "draft-mentions" }>,
  ) => Promise<{
    readonly mentions: ReadonlyArray<ProviderMention>;
    readonly commands?: ReadonlyArray<ProviderSlashCommand>;
  }>;
  /** Incremented whenever a thread's own setup choice changes, so cached `@` menu reads refresh. */
  readonly revision?: number;
  /** The Projects as this window last read them, for their live trust. */
  readonly projects?: ReadonlyArray<ProjectSummary>;
  /**
   * Sends the Project's whole trusted-provider list, as Project settings does.
   * Absent where this window holds no Project controller.
   */
  readonly setProjectNativeProviders?: (
    projectId: ProjectId,
    providers: KeyProviderDriverKinds,
  ) => Promise<boolean>;
}

export function useThreadNativeSetupServices(): ThreadNativeSetupServices | undefined {
  return useContext(ThreadNativeSetupContext);
}

const ThreadNativeSetupContext = createContext<ThreadNativeSetupServices | undefined>(undefined);

interface MentionLabels {
  readonly source: ReadAgentMentions | undefined;
  readonly destinations: ReadonlyMap<string, ChosenDestination>;
}

const AgentLabelContext = createContext<
  | {
      readonly destinations: MentionLabels["destinations"] | undefined;
      readonly remember: (key: string, value: ChosenDestination) => void;
    }
  | undefined
>(undefined);

export function useAgentLabels() {
  return useContext(AgentLabelContext);
}

export function ThreadNativeSetupProvider(props: {
  readonly services: ThreadNativeSetupServices | undefined;
  readonly children: ReactNode;
}) {
  // Keep selected names for recall and sent messages without persisting a
  // remote catalog or looking up a pasted address. A new host has new labels.
  const source = props.services?.readAgentMentions;
  const [labels, setLabels] = useState<MentionLabels>();
  const destinations = labels?.source === source ? labels?.destinations : undefined;
  const remember = (key: string, value: ChosenDestination) => {
    setLabels((last) => {
      const entries = new Map(last?.source === source ? last?.destinations : undefined);
      entries.delete(key);
      entries.set(key, value);
      const first = entries.keys().next();
      if (entries.size > 128 && !first.done) entries.delete(first.value);
      return { source, destinations: entries };
    });
  };
  return (
    <ThreadNativeSetupContext.Provider value={props.services}>
      <AgentLabelContext.Provider value={{ destinations, remember }}>
        {props.children}
      </AgentLabelContext.Provider>
    </ThreadNativeSetupContext.Provider>
  );
}
