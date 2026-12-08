import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import type { WorkThreadId } from "@octant/contracts";
import { decodeCodeTerminalId, type CodeTerminalId } from "@octant/contracts/code";
import type { ProjectId } from "@octant/contracts/projects";
import { Suspense, useContext, useEffect, useState } from "react";
import { TerminalTabCloseContext } from "../code/terminalTabClose";
import { workDockShellKey, workDockShells } from "./workDockShells";
import { ZenProjectTerminalCard } from "../shell/deferredSurfaces";
import { OctantEmpty } from "../ui/base/OctantEmpty";

type Shell =
  | { readonly kind: "starting" }
  | { readonly kind: "open"; readonly terminalId: CodeTerminalId; readonly startedHere: boolean }
  | { readonly kind: "refused"; readonly message: string };

/**
 * A Work window's Terminal tool: the person's own shell for the active local
 * Work Project, through the same Project terminal Zen's card shows. Opening
 * the tool is the person's act, so it starts the shell, with the Project's
 * Developer tools switch on or off.
 */
export function WorkProjectTerminal(props: {
  readonly client: ProjectTerminalClient;
  readonly projectId: ProjectId;
  readonly tabId: string;
  readonly workThreadId: WorkThreadId;
}) {
  const { client, projectId, tabId, workThreadId } = props;
  const closeTab = useContext(TerminalTabCloseContext);
  const [shell, setShell] = useState<Shell>({ kind: "starting" });
  useEffect(() => {
    const key = workDockShellKey({ projectId, workThreadId: String(workThreadId), tabId });
    let current = true;
    const start = async () => {
      const terminalId = decodeCodeTerminalId(crypto.randomUUID());
      const stop = () =>
        void client.execute({ kind: "stop", projectId, terminalId }).catch(() => undefined);
      try {
        const started = await client.execute({
          kind: "start",
          projectId,
          terminalId,
          columns: 100,
          rows: 30,
          workThreadId,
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
        workDockShells.set(key, terminalId);
        setShell({ kind: "open", terminalId, startedHere: true });
      } catch {
        // The reply was lost, not necessarily the start: stop whatever began.
        stop();
        if (current) {
          setShell({ kind: "refused", message: "The Project terminal could not be started." });
        }
      }
    };
    const known = workDockShells.get(key);
    void (async () => {
      if (known !== undefined) {
        // A shell the person stopped or exited is gone: the tool starts a new
        // one rather than showing the ended one with no way to restart it.
        const running = await client
          .execute({ kind: "list-running", projectId })
          .then((answer) =>
            answer.kind === "project-shells-running"
              ? answer.shells.some((listed) => String(listed.terminalId) === String(known))
              : false,
          )
          .catch(() => false);
        if (!current) return;
        if (running) {
          setShell({ kind: "open", terminalId: known, startedHere: false });
          return;
        }
        workDockShells.delete(key);
        // Whatever the list could not name is stopped, so none runs unseen.
        void client.execute({ kind: "stop", projectId, terminalId: known }).catch(() => undefined);
      }
      await start();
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
        {...(closeTab === undefined ? {} : { onCloseTab: closeTab })}
        projectId={projectId}
        startedHere={shell.startedHere}
        terminalId={shell.terminalId}
      />
    </Suspense>
  );
}
