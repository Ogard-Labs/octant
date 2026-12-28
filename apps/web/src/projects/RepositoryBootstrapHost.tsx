import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import { localHostDisplayName } from "@octant/client-runtime";
import { LOCAL_HOST_ID, type HostId } from "@octant/contracts/host";
import type { ProjectId, ProjectSummary } from "@octant/contracts/projects";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { useBootstrapDestinations } from "../host/useBootstrapDestinations";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import type { OpenRepositoryBootstrap } from "./addRepositoryToComputerContext";
import { AddRepositoryToComputerDialog } from "./AddRepositoryToComputerDialog";

interface RepositoryBootstrapRequest {
  readonly projectId?: ProjectId;
  readonly destinationHostId?: HostId;
  readonly onAdded?: (projectId: ProjectId) => void;
}

export interface RepositoryBootstrapSelection {
  readonly hostId: HostId;
  readonly projectId: string;
  readonly sequence: number;
}

export interface RepositoryBootstrapHostProps {
  readonly transports: HostFederationTransports;
  readonly allProjects: ReadonlyArray<ProjectSummary>;
  readonly hosts: ReadonlyArray<{ readonly hostId: HostId; readonly displayName: string }>;
  readonly sourceBootstrapPort: Readonly<{
    readonly baseUrl: string;
    readonly fetch?: typeof globalThis.fetch;
    readonly windowCapability?: string;
  }>;
  readonly onReady: Dispatch<SetStateAction<OpenRepositoryBootstrap | undefined>>;
  readonly onCompleted: (selection: RepositoryBootstrapSelection) => void;
}

export default function RepositoryBootstrapHost(props: RepositoryBootstrapHostProps): ReactNode {
  const completionSequence = useRef(0);
  const [request, setRequest] = useState<RepositoryBootstrapRequest | undefined>(undefined);
  const { canOpen, loading, destinations } = useBootstrapDestinations(props.transports, {
    open: request !== undefined,
    // A move or draft must never fall back to an unrelated computer.
    pinnedHostId: request?.onAdded ? request.destinationHostId : undefined,
    rankByProject: request?.projectId !== undefined,
  });

  const openBootstrap = useCallback<OpenRepositoryBootstrap>((target) => {
    setRequest(typeof target === "object" ? target : { projectId: target });
  }, []);

  const { onReady } = props;
  useEffect(() => {
    onReady(() => (canOpen ? openBootstrap : undefined));
    return () => onReady(undefined);
  }, [canOpen, onReady, openBootstrap]);

  const sourceBootstrapPort = useMemo(
    () => ({
      baseUrl: props.sourceBootstrapPort.baseUrl,
      fetch: props.sourceBootstrapPort.fetch ?? globalThis.fetch,
      windowCapability: props.sourceBootstrapPort.windowCapability ?? "",
    }),
    [props.sourceBootstrapPort],
  );

  const sourceHostName =
    props.hosts.find((host) => String(host.hostId) === String(LOCAL_HOST_ID))?.displayName ??
    localHostDisplayName();

  const localActiveCodeProjects = useMemo(
    () =>
      props.allProjects.filter(
        (
          project,
        ): project is Extract<ProjectSummary, { readonly type: typeof THREAD_ROUTE.checkout }> =>
          project.type === THREAD_ROUTE.checkout && project.lifecycle === "active",
      ),
    [props.allProjects],
  );
  const targetProject = useMemo(
    () =>
      request?.projectId === undefined
        ? undefined
        : localActiveCodeProjects.find(
            (candidate) => String(candidate.id) === String(request.projectId),
          ),
    [request?.projectId, localActiveCodeProjects],
  );

  return (
    <OctantDialogPresence>
      {request === undefined ? null : (
        <AddRepositoryToComputerDialog
          destinations={destinations}
          loadingDestinations={loading}
          {...(request.destinationHostId === undefined
            ? {}
            : { initialDestinationHostId: request.destinationHostId })}
          {...(request.onAdded && request.projectId !== undefined
            ? {}
            : { localProjects: localActiveCodeProjects })}
          onClose={() => setRequest(undefined)}
          onCompleted={(result) => {
            completionSequence.current += 1;
            if (request.onAdded) {
              if (result.destinationHostId === request.destinationHostId)
                request.onAdded(result.projectId);
              return;
            }
            props.onCompleted({
              hostId: result.destinationHostId,
              projectId: String(result.projectId),
              sequence: completionSequence.current,
            });
          }}
          open
          {...(targetProject === undefined ? {} : { project: targetProject })}
          sourceBootstrapPort={sourceBootstrapPort}
          sourceHostName={sourceHostName}
        />
      )}
    </OctantDialogPresence>
  );
}
