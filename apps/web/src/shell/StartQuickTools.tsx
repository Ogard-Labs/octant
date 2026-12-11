import type { ProjectBrowserClient } from "@octant/client-runtime/project-browser-client";
import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import { decodeCodeTerminalId, type CodeTerminalId } from "@octant/contracts/code";
import type { HostId } from "@octant/contracts/host";
import type { ProjectId } from "@octant/contracts/projects";
import type { RunningProjectShell } from "@octant/contracts/project-terminals";
import { MIN_ZEN_RESEARCH_DOCK_WIDTH } from "@octant/contracts/zen";
import { ArrowLeft, Globe, Terminal, type IconComponent } from "../ui/icons";
import {
  createContext,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ZenProjectResearchDock, ZenProjectTerminalCard } from "./deferredSurfaces";
import type { OctantHostBridge } from "./hostBridge";
import { projectShellOpenedWhere } from "../projects/projectShellOpened";
import { serverCodeProjectFor, useServerCodeProjects } from "../projects/serverProjectEntries";
import { useCloudMachineProjectWakeStatus } from "../projects/useCloudMachineProjectWake";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { samePollingData } from "../polling/samePollingData";
import "../styles/start-quick-tools.css";

/**
 * What a start screen needs to open a Project's own tools. A Project terminal
 * and a Project browser belong to the window and the Project, never a thread,
 * so a start screen (which has no thread yet) can open them. Absent outside
 * the local desktop or browser window that holds these clients.
 */
export interface StartQuickToolsServices {
  readonly hostId: HostId;
  readonly projectTerminalClient: ProjectTerminalClient;
  readonly projectBrowserClient: ProjectBrowserClient;
  readonly hostBridge?: OctantHostBridge;
  /** The Project's extra folders, so a terminal can start in one; main otherwise. */
  readonly extraFolders?: (projectId: ProjectId) => ReadonlyArray<string>;
  /** Where the list is drawn, for the words beside a running shell; a window unless said. */
  readonly shownOn?: "window" | "paired-browser";
}

export const StartQuickToolsContext = createContext<StartQuickToolsServices | undefined>(undefined);

/**
 * The Project a Code start screen chose, handed to the right dock, which
 * holds that Project's quick tools while the new task waits for its thread.
 * They once stood as a 320px column beside the start screen as well, which
 * pushed the composer off centre and contradicted the dock.
 *
 * Each start screen registers under its own draft scope and the dock reads
 * only the active pane's. With one shared value, two Code start screens in
 * split panes overwrote each other, and a draft that became a thread cleared
 * the other's Project, so its dock said the tools waited for the task.
 */
export interface StartQuickToolsPlacement {
  /** The active Code draft's chosen Project. */
  readonly projectId: ProjectId | undefined;
  readonly chooseProject: (draftScope: string, projectId: ProjectId | undefined) => void;
  /** A press on the header's Project terminal or Project browser button, waiting for the dock. */
  readonly request?: QuickToolRequest | undefined;
  /** The dock took the request: a later mount must not replay it. */
  readonly consumeRequest?: (() => void) | undefined;
  /** Which tool the dock has open, so the header's button reads pressed. */
  readonly reportOpen?: ((tool: QuickToolKind | undefined) => void) | undefined;
}

export type QuickToolKind = "terminal" | "browser";

/** The header button asks the dock for a tool; the nonce tells two presses apart. */
export interface QuickToolRequest {
  readonly tool: QuickToolKind;
  readonly nonce: number;
}

export const StartQuickToolsPlacementContext = createContext<StartQuickToolsPlacement | undefined>(
  undefined,
);

export function StartQuickToolsPlacementProvider(props: {
  /** The draft scope of the active pane's Code start screen, if it has one. */
  readonly activeDraftScope: string | undefined;
  readonly children: ReactNode;
  readonly request?: QuickToolRequest | undefined;
  readonly onConsumeRequest?: () => void;
  readonly onOpenChange?: (tool: QuickToolKind | undefined) => void;
  /** The active draft's chosen Project, for the header's Project tool buttons. */
  readonly onProjectChange?: (projectId: ProjectId | undefined) => void;
}) {
  const [chosen, setChosen] = useState<ReadonlyMap<string, ProjectId>>(() => new Map());
  const chooseProject = useCallback((draftScope: string, projectId: ProjectId | undefined) => {
    setChosen((current) => {
      if (current.get(draftScope) === projectId) return current;
      const next = new Map(current);
      if (projectId === undefined) next.delete(draftScope);
      else next.set(draftScope, projectId);
      return next;
    });
  }, []);
  const projectId =
    props.activeDraftScope === undefined ? undefined : chosen.get(props.activeDraftScope);
  const onProjectChange = props.onProjectChange;
  useEffect(() => onProjectChange?.(projectId), [onProjectChange, projectId]);
  const { request, onConsumeRequest, onOpenChange } = props;
  const placement = useMemo<StartQuickToolsPlacement>(
    () => ({
      projectId,
      chooseProject,
      request,
      consumeRequest: onConsumeRequest,
      reportOpen: onOpenChange,
    }),
    [projectId, chooseProject, request, onConsumeRequest, onOpenChange],
  );
  return (
    <StartQuickToolsPlacementContext.Provider value={placement}>
      {props.children}
    </StartQuickToolsPlacementContext.Provider>
  );
}

type OpenTool =
  | {
      readonly kind: "terminal";
      readonly terminalId: CodeTerminalId;
      /** This panel started the shell, rather than picking up a running one. */
      readonly startedHere: boolean;
    }
  | { readonly kind: "browser" };

/** How often the list asks the host which of the Project's shells are running. */
const RUNNING_SHELLS_REFRESH_MS = 5_000;

/**
 * The quick tools for a Project: its terminal and browser, opened without
 * starting a thread, and the Project's running shells to pick up, each with
 * where it was opened. At a window, closing the panel (or leaving it) stops a
 * shell this panel started, as it always has. On a paired browser the shell
 * is left running, so a command outlives the page that started it. A shell
 * picked up keeps running either way. The terminal's own Stop terminal action
 * ends any of them.
 */
export function StartQuickTools(props: {
  readonly projectId: ProjectId;
  /** The line under the list; a start screen says other tools wait for the task. */
  readonly note?: string;
}) {
  const services = useContext(StartQuickToolsContext);
  const [open, setOpen] = useState<OpenTool>();
  const [starting, setStarting] = useState(false);
  const [queuedTerminalAfterWake, setQueuedTerminalAfterWake] = useState(false);
  const [message, setMessage] = useState<string>();
  const [runningShells, setRunningShells] = useState<ReadonlyArray<RunningProjectShell>>([]);
  const runningTerminal = useRef<CodeTerminalId | undefined>(undefined);
  // One start at a time, whoever asks: the list's row is disabled while a
  // shell starts, but a header button's request is not a press on that row,
  // and a second start would overwrite the first shell's id and leave it
  // running with nothing able to stop it.
  const startInFlight = useRef(false);
  // Which panel-and-Project a start belongs to. A shell that finishes starting
  // after the panel left or the Project changed is stopped, not adopted.
  const generation = useRef(0);
  const placement = useContext(StartQuickToolsPlacementContext);
  const reportOpen = placement?.reportOpen;
  const request = placement?.request;
  const consumeRequest = placement?.consumeRequest;
  // A server Project's terminal is a login on its server. It has no other
  // folder here, and the browser would be this computer's, so neither is offered.
  const serverProjects = useServerCodeProjects();
  const serverProject = serverCodeProjectFor(
    serverProjects.allProjects ?? [...serverProjects.projects, ...serverProjects.workProjects],
    props.projectId,
  );
  const onServer = serverProject !== undefined;
  const wakeStatus = useCloudMachineProjectWakeStatus({ project: serverProject });
  const machineWaking = wakeStatus?.kind === "waking" || wakeStatus?.kind === "resuming";
  const cloudMachineState = serverProject?.cloudMachine?.state;
  const [awakeRevision, setAwakeRevision] = useState(0);
  const previousCloudState = useRef(cloudMachineState);
  useEffect(() => {
    const previous = previousCloudState.current;
    previousCloudState.current = cloudMachineState;
    if (cloudMachineState === "running" && previous !== undefined && previous !== "running") {
      setMessage(undefined);
      setAwakeRevision((revision) => revision + 1);
    }
  }, [cloudMachineState]);

  const stopsOnClose = (services?.shownOn ?? "window") === "window";
  // At a window, a shell opened here stops when the panel goes or the Project changes.
  useEffect(() => {
    const client = services?.projectTerminalClient;
    const projectId = props.projectId;
    return () => {
      generation.current += 1;
      const terminalId = runningTerminal.current;
      runningTerminal.current = undefined;
      if (stopsOnClose && client !== undefined && terminalId !== undefined) {
        void client.execute({ kind: "stop", projectId, terminalId }).catch(() => undefined);
      }
      setQueuedTerminalAfterWake(false);
      setOpen(undefined);
    };
  }, [props.projectId, services?.projectTerminalClient, stopsOnClose]);

  // While the list shows, it names the shells the host says this window or
  // device may pick up. A refusal or a lost answer names none.
  const listShown = open === undefined;
  useEffect(() => {
    const client = services?.projectTerminalClient;
    if (!listShown || client === undefined) return;
    let current = true;
    let inFlight = false;
    const read = () => {
      if (inFlight) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      inFlight = true;
      void client
        .execute({ kind: "list-running", projectId: props.projectId })
        .then((answer) => {
          if (!current) return;
          const next = answer.kind === "project-shells-running" ? answer.shells : [];
          setRunningShells((previous) => (samePollingData(previous, next) ? previous : next));
        })
        .catch(() => {
          if (current) setRunningShells((previous) => (previous.length === 0 ? previous : []));
        })
        .finally(() => {
          inFlight = false;
        });
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") read();
    };
    read();
    const timer = globalThis.setInterval(read, RUNNING_SHELLS_REFRESH_MS);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }
    return () => {
      current = false;
      globalThis.clearInterval(timer);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
    };
  }, [awakeRevision, listShown, props.projectId, services?.projectTerminalClient]);

  useEffect(() => {
    reportOpen?.(open?.kind);
  }, [open?.kind, reportOpen]);
  // Leaving the dock leaves nothing open for the header's buttons to claim.
  useEffect(() => () => reportOpen?.(undefined), [reportOpen]);

  // The header's Project terminal and Project browser buttons ask for a tool
  // by request, so the dock opens straight into it. A request that arrived
  // before this dock mounted is taken on mount, then cleared, so it never
  // replays when the dock is shown again.
  const openRef = useRef(open);
  openRef.current = open;
  const takeRequest = useRef<(tool: QuickToolKind) => void>(() => undefined);
  const startQueuedTerminal = useRef<() => void>(() => undefined);
  useEffect(() => {
    if (request === undefined || services === undefined) return;
    consumeRequest?.();
    takeRequest.current(request.tool);
  }, [consumeRequest, request, services]);
  useEffect(() => {
    if (!queuedTerminalAfterWake || machineWaking) return;
    setQueuedTerminalAfterWake(false);
    if (wakeStatus === undefined && openRef.current === undefined) {
      startQueuedTerminal.current();
    }
  }, [machineWaking, queuedTerminalAfterWake, wakeStatus]);

  if (services === undefined) return null;
  const { projectTerminalClient } = services;

  async function openTerminal(folder?: string): Promise<void> {
    if (startInFlight.current || machineWaking) return;
    startInFlight.current = true;
    const startedFor = generation.current;
    setStarting(true);
    setMessage(undefined);
    const terminalId = decodeCodeTerminalId(crypto.randomUUID());
    const stop = () =>
      void projectTerminalClient
        .execute({ kind: "stop", projectId: props.projectId, terminalId })
        .catch(() => undefined);
    try {
      const started = await projectTerminalClient.execute({
        kind: "start",
        projectId: props.projectId,
        terminalId,
        columns: 80,
        rows: 24,
        ...(folder === undefined ? {} : { folder }),
      });
      if (started.kind === "project-terminal-refused") {
        setMessage(started.message);
        return;
      }
      if (started.kind !== "project-terminal" || started.terminal.state !== "running") {
        setMessage("The Project terminal did not start.");
        return;
      }
      if (startedFor !== generation.current) {
        stop();
        return;
      }
      runningTerminal.current = terminalId;
      setOpen({ kind: "terminal", terminalId, startedHere: true });
    } catch {
      // The reply was lost, not necessarily the start: stop whatever began.
      setMessage("The Project terminal could not be started.");
      stop();
    } finally {
      startInFlight.current = false;
      setStarting(false);
    }
  }

  startQueuedTerminal.current = () => {
    void openTerminal();
  };

  takeRequest.current = (tool) => {
    // A request that lands while a shell is starting is dropped: the tool it
    // asks for is either that shell or one the person can ask for again.
    if (startInFlight.current) return;
    if (openRef.current?.kind === tool) return;
    if (openRef.current !== undefined) close();
    if (tool === "browser") {
      setQueuedTerminalAfterWake(false);
      if (!onServer) setOpen({ kind: "browser" });
    } else if (machineWaking) {
      // Hold the header's Project terminal request until the cloud machine
      // finishes waking, then open the shell automatically.
      setQueuedTerminalAfterWake(true);
    } else {
      setQueuedTerminalAfterWake(false);
      void openTerminal();
    }
  };

  function close(): void {
    const terminalId = runningTerminal.current;
    runningTerminal.current = undefined;
    if (stopsOnClose && terminalId !== undefined) {
      void projectTerminalClient
        .execute({ kind: "stop", projectId: props.projectId, terminalId })
        .catch(() => undefined);
    }
    setOpen(undefined);
  }

  if (open === undefined) {
    return (
      // The section this list stands in is already headed "Project tools".
      <aside aria-label="Project tools" className="start-quick-tools">
        <div className="start-quick-tools__list" role="group" aria-label="Open for this Project">
          <QuickToolRow
            disabled={starting || machineWaking}
            icon={Terminal}
            label={starting ? "Starting terminal…" : machineWaking ? "Waking…" : "Terminal"}
            onSelect={() => void openTerminal()}
          />
          {(onServer ? [] : (services.extraFolders?.(props.projectId) ?? [])).map((folder) => (
            <QuickToolRow
              disabled={starting}
              icon={Terminal}
              key={folder}
              label={`Terminal in ${folder.split("/").filter(Boolean).at(-1) ?? folder}`}
              onSelect={() => void openTerminal(folder)}
            />
          ))}
          {runningShells.map((shell) => (
            <QuickToolRow
              disabled={starting}
              icon={Terminal}
              key={String(shell.terminalId)}
              label={`Terminal opened ${projectShellOpenedWhere(shell.openedFrom, services.shownOn ?? "window")}`}
              onSelect={() => {
                // Picked up, not started here: closing the panel leaves it running.
                setMessage(undefined);
                setOpen({ kind: "terminal", terminalId: shell.terminalId, startedHere: false });
              }}
            />
          ))}
          {onServer ? null : (
            <QuickToolRow
              disabled={starting}
              icon={Globe}
              label="Browser"
              onSelect={() => {
                setMessage(undefined);
                setOpen({ kind: "browser" });
              }}
            />
          )}
          {wakeStatus === undefined ? null : (
            <OctantAlert
              action={
                wakeStatus.action === undefined ? undefined : (
                  <OctantButton
                    onClick={wakeStatus.action.onClick}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    {wakeStatus.action.label}
                  </OctantButton>
                )
              }
              className="start-quick-tools__message"
              {...(wakeStatus.label === undefined ? {} : { label: wakeStatus.label })}
              role={wakeStatus.role}
              tone={wakeStatus.tone}
            >
              {wakeStatus.text}
            </OctantAlert>
          )}
          {message === undefined ? null : (
            <OctantAlert className="start-quick-tools__message" tone="warning">
              {message}
            </OctantAlert>
          )}
          <p className="oct-row-detail start-quick-tools__note">
            {props.note ?? "Other tools open once the thread starts"}
          </p>
        </div>
      </aside>
    );
  }

  return (
    <aside
      aria-label={open.kind === "terminal" ? "Project terminal" : "Project browser"}
      className="start-quick-tools start-quick-tools--open"
    >
      <header className="start-quick-tools__head">
        <OctantButton onClick={close} size="sm" type="button" variant="ghost">
          <span className="start-quick-tools__back">
            <ArrowLeft aria-hidden="true" size={16} />
            Quick tools
          </span>
        </OctantButton>
      </header>
      <div className="start-quick-tools__body">
        <Suspense fallback={null}>
          {open.kind === "terminal" ? (
            <ZenProjectTerminalCard
              client={projectTerminalClient}
              live
              projectId={props.projectId}
              startedHere={open.startedHere}
              terminalId={open.terminalId}
            />
          ) : (
            <ZenProjectResearchDock
              client={services.projectBrowserClient}
              dock={{
                project: { hostId: services.hostId, projectId: props.projectId, mode: "code" },
                width: MIN_ZEN_RESEARCH_DOCK_WIDTH,
                collapsed: false,
              }}
              {...(services.hostBridge === undefined ? {} : { hostBridge: services.hostBridge })}
              onCollapse={(collapsed) => {
                if (collapsed) close();
              }}
              onUndock={close}
            />
          )}
        </Suspense>
      </div>
    </aside>
  );
}

function QuickToolRow(props: {
  readonly icon: IconComponent;
  readonly label: string;
  readonly disabled: boolean;
  readonly onSelect: () => void;
}) {
  const Icon = props.icon;
  return (
    <OctantButton disabled={props.disabled} onClick={props.onSelect} type="button" variant="ghost">
      <span className="start-quick-tools__row">
        <Icon aria-hidden="true" size={16} />
        <span>{props.label}</span>
      </span>
    </OctantButton>
  );
}
