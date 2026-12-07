import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import { decodeCodeTerminalId, type CodeTerminalId } from "@octant/contracts/code";
import type { ProjectId } from "@octant/contracts/projects";
import type { WorkThreadId } from "@octant/contracts";
import { Suspense, useEffect, useState } from "react";
import { ZenProjectTerminalCard } from "../shell/deferredSurfaces";
import { OctantEmpty } from "../ui/base/OctantEmpty";

/**
 * The shell each Work dock Terminal tab opened, by Project and tab. Moving to
 * another tool and back reattaches to it rather than starting another; only
 * closing the tab stops it (`stopWorkDockShell`), since a Project terminal has
 * no thread to reach it from once its tab has gone.
 */
const shells = new Map<string, CodeTerminalId>();

function shellKey(projectId: ProjectId, tabId: string): string {
  return `${String(projectId)}\u0000${tabId}`;
}

/** Ends the shell a Work dock Terminal tab opened, as the tab closes. */
export function stopWorkDockShell(
  client: ProjectTerminalClient,
  projectId: ProjectId,
  tabId: string,
): void {
  const key = shellKey(projectId, tabId);
  const terminalId = shells.get(key);
  if (terminalId === undefined) return;
  shells.delete(key);
  void client.execute({ kind: "stop", projectId, terminalId }).catch(() => undefined);
}

type Shell =
  | { readonly kind: "starting" }
  | { readonly kind: "open"; readonly terminalId: CodeTerminalId; readonly startedHere: boolean }
  | { readonly kind: "refused"; readonly message: string };

/**
 * A Work window's Terminal tool: the person's own shell at the root of the
 * active local Work Project, through the same Project terminal Zen's card
 * shows. Opening the tool is the person's act, so it starts the shell, with
 * the Project's Developer tools switch on or off.
 */
export function WorkProjectTerminal(props: {
  readonly client: ProjectTerminalClient;
  readonly projectId: ProjectId;
  readonly tabId: string;
  /** The Work thread the dock is open for, when it belongs to the Project. */
  readonly workThreadId?: WorkThreadId;
}) {
  const { client, projectId, tabId, workThreadId } = props;
  const [shell, setShell] = useState<Shell>(() => {
    const known = shells.get(shellKey(projectId, tabId));
    return known === undefined
      ? { kind: "starting" }
      : { kind: "open", terminalId: known, startedHere: false };
  });
  useEffect(() => {
    const key = shellKey(projectId, tabId);
    const known = shells.get(key);
    if (known !== undefined) {
      setShell({ kind: "open", terminalId: known, startedHere: false });
      return;
    }
    let current = true;
    const terminalId = decodeCodeTerminalId(crypto.randomUUID());
    const stop = () =>
      void client.execute({ kind: "stop", projectId, terminalId }).catch(() => undefined);
    setShell({ kind: "starting" });
    void (async () => {
      try {
        const started = await client.execute({
          kind: "start",
          projectId,
          terminalId,
          columns: 100,
          rows: 30,
          ...(workThreadId === undefined ? {} : { workThreadId }),
        });
        if (started.kind === "project-terminal-refused") {
          if (current) setShell({ kind: "refused", message: started.message });
          return;
        }
        if (started.kind !== "project-terminal" || started.terminal.state !== "running") {
          if (current)
            setShell({ kind: "refused", message: "The Project terminal did not start." });
          return;
        }
        // A tool closed while its shell started leaves no tab to reach it.
        if (!current) {
          stop();
          return;
        }
        shells.set(key, terminalId);
        setShell({ kind: "open", terminalId, startedHere: true });
      } catch {
        // The reply was lost, not necessarily the start: stop whatever began.
        stop();
        if (current) {
          setShell({ kind: "refused", message: "The Project terminal could not be started." });
        }
      }
    })();
    return () => {
      current = false;
    };
  }, [client, projectId, tabId, workThreadId]);

  if (shell.kind === "starting") {
    return <OctantEmpty state="loading" title="Starting the Project terminal" />;
  }
  if (shell.kind === "refused") {
    return (
      <OctantEmpty
        message={shell.message}
        role="alert"
        state="warning"
        title="No terminal attached"
      />
    );
  }
  return (
    <Suspense fallback={<OctantEmpty state="loading" title="Loading the Project terminal" />}>
      <ZenProjectTerminalCard
        client={client}
        live
        projectId={projectId}
        startedHere={shell.startedHere}
        terminalId={shell.terminalId}
      />
    </Suspense>
  );
}
