import type { HostId } from "@octant/contracts/host";
import type { ProjectId } from "@octant/contracts/projects";
import { createContext } from "react";
import type { PairedComputersBridge } from "../shell/hostBridge";

export interface PairedProjectRequest {
  readonly projectId?: string;
  readonly sequence: number;
  readonly fromDraft?: boolean;
}

export interface CheckoutDraftComputers {
  readonly pairing: PairedComputersBridge;
  readonly select: (hostId: HostId, projectId?: ProjectId) => void;
}

export const CheckoutDraftComputerContext = createContext<CheckoutDraftComputers | undefined>(
  undefined,
);

export type OpenRepositoryBootstrap = (
  target:
    | ProjectId
    | {
        readonly destinationHostId: HostId;
        readonly projectId?: ProjectId;
        readonly onAdded?: (projectId: ProjectId) => void;
      },
) => void;

/** Opens the modal to clone a local checkout Project onto another paired computer. */
export const AddRepositoryToComputerContext = createContext<OpenRepositoryBootstrap | undefined>(
  undefined,
);
