import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import type { ThreadId } from "@octant/contracts";
import { decodeCodeTerminalId, type CodeTerminalId } from "@octant/contracts/checkout-threads";
import type { ProjectId } from "@octant/contracts/projects";
import { Suspense, useContext, useEffect, useState } from "react";
import { publishRunningProgram } from "../checkout/terminalShellPrograms";
import { TerminalTabCloseContext } from "../checkout/terminalTabClose";
import { useTabActivatedThisSession } from "../shell/TabActivation";
import { forgetWorkDockShell, knownWorkDockShell, rememberWorkDockShell } from "./workDockShells";
import { dockTerminalTabKey, workspaceDockTabId } from "./workspaceDockTab";
import { ZenProjectTerminalCard } from "../shell/deferredSurfaces";
import { ToolUnavailable } from "../shell/ToolUnavailable";
import { OctantEmpty } from "../ui/base/OctantEmpty";

type Shell =
  | { readonly kind: "starting" }
  /** Restored with the layout: no shell of its own yet, and none starts unasked. */
  | { readonly kind: "waiting" }
  | { readonly kind: "open"; readonly terminalId: CodeTerminalId; readonly startedHere: boolean }
  | { readonly kind: "refused"; readonly message: string; readonly retry: boolean };

/**
 * A Work window's Terminal tool: the person's own shell for the active local
 * folder Project, through the same Project terminal Zen's card shows. Opening
 * the tool is the person's act, so it starts the shell, with the Project's
 * Developer tools switch on or off. A tab that only came back with the layout
 * reattaches the shell it had and starts none until the person brings it
 * forward or asks.
 */
export function WorkProjectTerminal(props: {
  readonly client: ProjectTerminalClient;
  readonly projectId: ProjectId;
  readonly tabId: string;
  readonly folderThreadId: ThreadId;
}) {
  const { client, projectId, tabId, folderThreadId } = props;
  const closeTab = useContext(TerminalTabCloseContext);
  const activated = useTabActivatedThisSession(workspaceDockTabId(tabId, "terminal"));
  const [asked, setAsked] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [shell, setShell] = useState<Shell>({ kind: "starting" });
  const mayStart = activated || asked;
  useEffect(() => {
    const place = { projectId, folderThreadId: String(folderThreadId), tabId };
    let current = true;
    const start = async () => {
      if (!mayStart) {
        setShell({ kind: "waiting" });
        return;
      }
      setShell({ kind: "starting" });
      const terminalId = decodeCodeTerminalId(crypto.randomUUID());
      // Forgets this start's shell, never one a later start remembered since.
      const forget = () => {
        if (String(knownWorkDockShell(place)) === String(terminalId)) forgetWorkDockShell(place);
      };
      const stop = () => {
        forget();
        void client.execute({ kind: "stop", projectId, terminalId }).catch(() => undefined);
      };
      // A tool that moved to the other panel mounted again there and
      // reattached this shell, which is still remembered; one that closed
      // forgot it, and then nothing reaches the shell, so it stops.
      const abandon = () => {
        if (String(knownWorkDockShell(place)) !== String(terminalId)) stop();
      };
      // Remembered before the start is answered: the host runs the shell for
      // its thread's life whether or not a window claims it, so a window that
      // reloads meanwhile reattaches it rather than starting a second beside
      // one no tab reaches.
      rememberWorkDockShell(place, terminalId);
      try {
        const started = await client.execute({
          kind: "start",
          projectId,
          terminalId,
          columns: 100,
          rows: 30,
          folderThreadId,
        });
        if (started.kind === "project-terminal-refused") {
          forget();
          if (current) setShell({ kind: "refused", message: started.message, retry: false });
          return;
        }
        if (started.kind !== "project-terminal" || started.terminal.state !== "running") {
          forget();
          if (current) {
            setShell({
              kind: "refused",
              message: "The Project terminal did not start.",
              retry: true,
            });
          }
          return;
        }
        if (!current) {
          abandon();
          return;
        }
        setShell({ kind: "open", terminalId, startedHere: true });
      } catch {
        // The reply was lost, not necessarily the start: stop whatever began.
        if (!current) {
          abandon();
          return;
        }
        stop();
        setShell({
          kind: "refused",
          message: "The Project terminal could not be started.",
          retry: true,
        });
      }
    };
    const known = knownWorkDockShell(place);
    void (async () => {
      if (known !== undefined) {
        // A shell the person stopped or exited is gone: the tool starts a new
        // one rather than showing the ended one with no way to restart it.
        // A list that did not come back says nothing about the shell, so it
        // is neither stopped nor replaced; the person tries again.
        const listed = await client
          .execute({ kind: "list-running", projectId })
          .then((answer) =>
            answer.kind === "project-shells-running"
              ? answer.shells.some((entry) => String(entry.terminalId) === String(known))
              : undefined,
          )
          .catch(() => undefined);
        if (!current) return;
        if (listed === undefined) {
          setShell({
            kind: "refused",
            message: "The Project's shells could not be listed, so this Terminal is not attached.",
            retry: true,
          });
          return;
        }
        if (listed) {
          setShell({ kind: "open", terminalId: known, startedHere: false });
          return;
        }
        forgetWorkDockShell(place);
        // Whatever the list did not name is stopped, so none runs unseen.
        void client.execute({ kind: "stop", projectId, terminalId: known }).catch(() => undefined);
      }
      await start();
    })();
    return () => {
      current = false;
    };
  }, [attempt, client, mayStart, projectId, tabId, folderThreadId]);

  if (shell.kind === "starting") {
    return <OctantEmpty state="loading" title="Starting the Project terminal" />;
  }
  if (shell.kind === "waiting") {
    return (
      <ToolUnavailable
        action={{ label: "Start terminal", onClick: () => setAsked(true) }}
        reason="Octant never restarts a terminal on its own."
        title="No terminal attached"
        tool="terminal"
      />
    );
  }
  if (shell.kind === "refused") {
    return (
      <ToolUnavailable
        {...(shell.retry
          ? { action: { label: "Try again", onClick: () => setAttempt((count) => count + 1) } }
          : {})}
        reason={shell.message}
        failed
        title="No terminal attached"
        tool="terminal"
      />
    );
  }
  return (
    <Suspense fallback={<OctantEmpty state="loading" title="Loading the Project terminal" />}>
      <ZenProjectTerminalCard
        client={client}
        live
        {...(closeTab === undefined ? {} : { onCloseTab: closeTab })}
        onRunningProgram={(program) =>
          publishRunningProgram(dockTerminalTabKey(tabId, String(folderThreadId)), program)
        }
        projectId={projectId}
        startedHere={shell.startedHere}
        terminalId={shell.terminalId}
      />
    </Suspense>
  );
}
