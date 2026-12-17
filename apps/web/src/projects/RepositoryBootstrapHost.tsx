import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import { localHostDisplayName } from "@octant/client-runtime";
import { LOCAL_HOST_ID, type HostId } from "@octant/contracts/host";
import type { ProjectId, ProjectSummary } from "@octant/contracts/projects";
import {
  useCallback,
  useEffect,
  useMemo,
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
  const [refreshKey, setRefreshKey] = useState(0);
  const [request, setRequest] = useState<RepositoryBootstrapRequest | undefined>(undefined);
  const destinations = useBootstrapDestinations(props.transports, refreshKey);

  const openBootstrap = useCallback<OpenRepositoryBootstrap>((target) => {
    setRequest(typeof target === "object" ? target : { projectId: target });
  }, []);

  const hasDestinations = destinations.length > 0;
  const { onReady } = props;
  useEffect(() => {
    onReady(() => (hasDestinations ? openBootstrap : undefined));
    return () => onReady(undefined);
  }, [hasDestinations, onReady, openBootstrap]);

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
        (project): project is Extract<ProjectSummary, { readonly type: "code" }> =>
          project.type === "code" && project.lifecycle === "active",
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

  // A move or draft must never fall back to another computer or local repository
  // when the reviewed one disappears while the dialog is open.
  const choices = useMemo(
    () =>
      request?.onAdded
        ? destinations.filter((target) => target.hostId === request.destinationHostId)
        : destinations,
    [destinations, request],
  );
  return (
    <OctantDialogPresence>
      {request === undefined ? null : (
        <AddRepositoryToComputerDialog
          destinations={choices}
          {...(request.destinationHostId === undefined
            ? {}
            : { initialDestinationHostId: request.destinationHostId })}
          {...(request.onAdded && request.projectId !== undefined
            ? {}
            : { localProjects: localActiveCodeProjects })}
          onClose={() => setRequest(undefined)}
          onCompleted={(result) => {
            const nextSequence = refreshKey + 1;
            setRefreshKey(nextSequence);
            if (request.onAdded) {
              if (result.destinationHostId === request.destinationHostId)
                request.onAdded(result.projectId);
              return;
            }
            props.onCompleted({
              hostId: result.destinationHostId,
              projectId: String(result.projectId),
              sequence: nextSequence,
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
