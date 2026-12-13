import {
  type KeyProviderDriverKinds,
  type ProjectId,
  type ProjectSummary,
  type ProviderInstanceId,
  type ProviderInstance,
  type ProviderModel,
  type ProviderMention,
  type ThreadNativeSetupChoice,
  type ThreadNativeSetupRequest,
  type ThreadProjectCode,
} from "@octant/contracts";
import { createContext, useContext, type ReactNode } from "react";

/** What the control needs from the host: the choice per thread, and the accounts that can have one. */
export interface ThreadNativeSetupServices {
  readonly instances: ReadonlyArray<Pick<ProviderInstance, "id" | "driverKind">>;
  readonly read: (threadId: string) => Promise<ThreadNativeSetupChoice>;
  readonly change: (
    threadId: string,
    providerInstanceId: ProviderInstanceId,
    choice: ThreadNativeSetupChoice,
  ) => Promise<ThreadNativeSetupChoice>;
  /** Whether a Work or Code thread's Project holds its provider's own Project code, and its trust. */
  readonly readProjectCode?: (
    threadId: string,
    mode: "work" | "code",
  ) => Promise<ThreadProjectCode>;
  /** Additional models that belong only to the thread or draft's folder. */
  readonly readModels?: (
    request: Extract<ThreadNativeSetupRequest, { kind: "mentions" | "draft-mentions" }>,
  ) => Promise<ReadonlyArray<ProviderModel>>;
  /** Provider skills and plugins available for a Work or Code thread or draft in its bound folder. */
  readonly readMentions?: (
    request: Extract<ThreadNativeSetupRequest, { kind: "mentions" | "draft-mentions" }>,
  ) => Promise<ReadonlyArray<ProviderMention>>;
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

export function ThreadNativeSetupProvider(props: {
  readonly services: ThreadNativeSetupServices | undefined;
  readonly children: ReactNode;
}) {
  return (
    <ThreadNativeSetupContext.Provider value={props.services}>
      {props.children}
    </ThreadNativeSetupContext.Provider>
  );
}
