import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeThreadId,
  type CodeOperationId,
  type NavigatorAssistantModelRef,
  type ProjectId,
} from "@octant/contracts";
import { memo, Suspense, useCallback, useMemo, useRef, type ReactNode } from "react";
import type { createLaunchedShellClients } from "./createLaunchedShellClients";
import type { NavigatorConversationClients } from "../navigator/NavigatorPanel";
import type { useNavigatorAssistant } from "../navigator/useNavigatorAssistant";
import type { useProjectController } from "../projects/useProjectController";
import {
  ZenCanvasCard,
  ZenProjectResearchDock,
  ZenProjectTerminalCard,
  ZenResearchDock,
  ZenSurface,
  ZenTerminalCard,
} from "../shell/deferredSurfaces";
import type { OctantHostBridge } from "../shell/hostBridge";
import type { useShellController } from "../shell/useShellController";
import type { useSidebarBackgroundFetcher } from "../shell/useShellPresentation";
import type { ThreadWithCheckout } from "@octant/contracts/checkout-threads";
import type { ThemeSettings } from "@octant/contracts/theme";
import type { ZenSourceContext } from "@octant/contracts/zen";
import type { resolveAppBackground } from "@octant/domain/theme-policy";
import type { AskPresentationState } from "@octant/theme/status-presentation";
import { resolveZenLiveThreadCard, type ZenLiveThreadClients } from "../zen/ZenLiveThreadCards";
import {
  resolveZenProjectTerminalTarget,
  resolveZenTerminalPinTarget,
} from "../zen/zenThreadActions";
import type { CommandThread } from "../palette/buildOctantCommands";
import { ThemeSettingsProvider } from "../theme/ThemeSettingsProvider";
import { ZenRoot } from "../zen/ZenRoot";
import type { useZenController } from "../zen/useZenController";
import type { ZenHeldDesks } from "../zen/zenGeometry";
import { useZenWaitingThreads } from "../zen/zenWaitingThreads";
import type { ShellActions } from "./shellActions";

export interface ZenContainerProps {
  readonly actions: Pick<
    ShellActions,
    "addZenBrowser" | "addZenProjectTerminal" | "addZenTerminal" | "openSettings"
  >;
  readonly allProjects: ReturnType<typeof useProjectController>["allProjects"];
  readonly appBackground: ReturnType<typeof resolveAppBackground> | undefined;
  readonly appBackgroundFetcher: ReturnType<typeof useSidebarBackgroundFetcher>;
  readonly children: ReactNode;
  readonly clients: ReturnType<typeof createLaunchedShellClients>;
  readonly checkoutThreads: ReadonlyArray<ThreadWithCheckout> | undefined;
  readonly createCodeOperationId: () => CodeOperationId;
  readonly hostBridge?: OctantHostBridge;
  /**
   * Opens a thread in the shell: from the Project browser's agent pages, and to
   * answer a request its card on the desk has no room for.
   */
  readonly onOpenThread?: (thread: CommandThread) => void;
  readonly navigatorAssistant: ReturnType<typeof useNavigatorAssistant>;
  /** What the window lends Navigator to show its conversation as a thread. */
  readonly navigatorConversation?: NavigatorConversationClients;
  /** What the window shows above Navigator's conversation in Zen. */
  readonly navigatorLead?: ReactNode;
  /** Saves the model Navigator runs on inline, matching the other Navigator fronts. */
  readonly onChooseNavigatorModel?: (model: NavigatorAssistantModelRef) => void;
  readonly serverUrl: string;
  /** The person's theme. Zen draws it in its dark mode whichever mode the window is in. */
  readonly theme: ThemeSettings | undefined;
  readonly windowCapability: string;
  /** The threads the sidebar says Needs you of, by id, each with what it asks for. */
  readonly waitingThreadAsks: ReadonlyMap<string, AskPresentationState>;
  /** What the window has read already of the requests that wait, and what answers them. */
  readonly windowRequests?: NonNullable<ZenLiveThreadClients["windowRequests"]>;
  readonly workspace: NonNullable<ReturnType<typeof useShellController>["workspace"]>;
  readonly zen: ReturnType<typeof useZenController>;
  readonly zenLiveThreadClients: ZenLiveThreadClients;
  /**
   * The window's Work task's provider program, when it has one a terminal can
   * open, and the Project that task belongs to.
   */
  readonly workProviderTerminal?: { readonly projectId: ProjectId; readonly name: string };
}

/**
 * Zen: the presentation aggregate drawn over the shell when it is active. The
 * shell (this container's children) stays mounted underneath; the surface and
 * its cards mount only while Zen is active, so an inactive Zen costs the shell
 * nothing per render.
 */
export const ZenContainer = memo(function ZenContainer(props: ZenContainerProps) {
  const { actions, allProjects, checkoutThreads, navigatorAssistant, workspace, zen } = props;
  const resolvedAppBackground = props.appBackground;
  const sidebarBackgroundFetcher = props.appBackgroundFetcher;
  const {
    browserAutomationClient,
    canvasClient,
    checkoutThreadClient,
    projectBrowserClient,
    projectTerminalClient,
  } = props.clients;
  const { createCodeOperationId, serverUrl, windowCapability } = props;
  // The desk stands on a night photo, so its windows are dark in a light theme
  // too: white windows and pale sheets were the brightest things on it.
  const nightTheme = useMemo<ThemeSettings | undefined>(
    () => (props.theme === undefined ? undefined : { ...props.theme, mode: "dark" }),
    [props.theme],
  );
  const { windowRequests } = props;
  const zenLiveThreadClients = useMemo<ZenLiveThreadClients>(
    () => ({
      ...props.zenLiveThreadClients,
      ...(windowRequests === undefined ? {} : { windowRequests }),
    }),
    [props.zenLiveThreadClients, windowRequests],
  );
  const waitingThreadAsks = useZenWaitingThreads(
    zen.active,
    props.waitingThreadAsks,
    windowRequests?.shared.read,
  );

  // The Project a browser opens for: the one the active mode holds when that
  // is Work or Code, otherwise the window's checkout Project, then its Work one.
  const zenProjectBrowserTarget = useMemo(() => {
    const modes: ReadonlyArray<FolderBoundRoute> =
      workspace.activeMode === THREAD_ROUTE.folder
        ? [THREAD_ROUTE.folder, THREAD_ROUTE.checkout]
        : [THREAD_ROUTE.checkout, THREAD_ROUTE.folder];
    for (const mode of modes) {
      const projectId = workspace.contextByMode[mode].projectId ?? undefined;
      if (projectId === undefined) continue;
      const project = allProjects.find(
        (candidate) =>
          String(candidate.id) === String(projectId) &&
          candidate.type === mode &&
          candidate.lifecycle === "active",
      );
      if (project !== undefined) return { projectId: project.id, name: project.name };
    }
    return undefined;
  }, [allProjects, workspace]);

  // Asked while the Add terminal menu renders, so it is a prop derived here
  // rather than an action: actions answer with the committed render, and a
  // thread the menu is drawing for must be judged by the same render.
  const canAddTerminal = useCallback(
    (sourceContext: ZenSourceContext): boolean =>
      resolveZenTerminalPinTarget(sourceContext, checkoutThreads ?? []) !== undefined,
    [checkoutThreads],
  );

  // The host names only the shells this window may pick up, and none of a
  // Project it does not hold; a refusal or a lost answer offers none.
  const readProjectShells = useCallback(
    async (projectId: ProjectId) => {
      const answer = await projectTerminalClient.execute({ kind: "list-running", projectId });
      return answer.kind === "project-shells-running" ? answer.shells : [];
    },
    [projectTerminalClient],
  );

  const zenProjectTerminalTarget = useMemo(
    () => resolveZenProjectTerminalTarget(workspace, allProjects),
    [allProjects, workspace],
  );

  // The shells this window started for a card, until that card has drawn
  // their opening. Only such a card answers the questions in the output it
  // draws first; a card pinned from a Running terminal row or restored with a
  // space draws past output. The id is recorded in the same turn as the pin's
  // answer is applied, before React next renders, so the card the pin added
  // already reads it.
  const startedHere = useRef(new Set<string>());
  const startProjectTerminal: ShellActions["addZenProjectTerminal"] = async (...start) => {
    const terminalId = await actions.addZenProjectTerminal(...start);
    if (terminalId !== undefined) startedHere.current.add(String(terminalId));
    return terminalId;
  };

  // Where a person put cards on a desk this window tiles is this window's own
  // and stored nowhere, so it is kept here while Zen is closed.
  const heldDesks = useRef<ZenHeldDesks>(new Map());

  return (
    <ZenRoot
      active={zen.active}
      enabled={zen.enabled}
      onCycleSpace={(step) => void zen.cycleSpace(step)}
      onExit={zen.exitZen}
      onToggle={() => {
        if (zen.active) zen.exitZen();
        else void zen.enterZen();
      }}
      zen={
        zen.space === null ? (
          <div className="zen-surface-fallback" role="status">
            Opening Zen…
          </div>
        ) : (
          <ThemeSettingsProvider
            overWindow
            rememberMode={false}
            {...(nightTheme === undefined ? {} : { settings: nightTheme })}
          >
            <Suspense
              fallback={
                <div className="zen-surface-fallback" role="status">
                  Opening Zen…
                </div>
              }
            >
              <ZenSurface
                {...(resolvedAppBackground === undefined
                  ? {}
                  : { appBackground: resolvedAppBackground })}
                appBackgroundFetcher={sidebarBackgroundFetcher}
                mono={props.theme?.style === "mono"}
                assistant={zen.assistant}
                focusZone={zen.focusZone}
                heldDesks={heldDesks}
                renderTerminal={({ element, activity }) => {
                  // The card acts under the thread that owns the shell, so its
                  // posture is that thread's own. A thread this window can no
                  // longer see is a card that opens nothing.
                  const owner = checkoutThreads?.find(
                    (candidate) => String(candidate.id) === String(element.sourceContext.threadId),
                  );
                  if (owner === undefined) return undefined;
                  return (
                    <Suspense fallback={null}>
                      <ZenTerminalCard
                        client={checkoutThreadClient}
                        createOperationId={createCodeOperationId}
                        executionPolicy={owner.executionPolicy}
                        live={activity.activity === "live"}
                        scope={{
                          checkoutId: element.checkoutId,
                          threadId: owner.id,
                        }}
                        terminalId={element.terminalId}
                      />
                    </Suspense>
                  );
                }}
                renderCanvas={({ element }) => {
                  // The card reads the same document a workspace tab reads, so it
                  // needs the same client and no authority of its own. Without one
                  // the card says it cannot read rather than showing nothing.
                  if (canvasClient === undefined) return undefined;
                  return (
                    <Suspense fallback={null}>
                      <ZenCanvasCard canvasId={element.canvasId} client={canvasClient} />
                    </Suspense>
                  );
                }}
                renderResearchDock={({ dock, threadTitle }) => {
                  if ("project" in dock) {
                    // A Project's own browser: the person's page, in a context
                    // no thread shares. The host decides whether this window
                    // still holds the Project each time the dock asks.
                    return (
                      <Suspense fallback={null}>
                        <ZenProjectResearchDock
                          client={projectBrowserClient}
                          dock={dock}
                          {...(props.onOpenThread === undefined
                            ? {}
                            : {
                                onOpenThread: (threadId, title, mode) =>
                                  props.onOpenThread?.({
                                    threadId,
                                    title,
                                    mode,
                                    projectId: String(dock.project.projectId),
                                  }),
                              })}
                          {...(props.hostBridge === undefined
                            ? {}
                            : { hostBridge: props.hostBridge })}
                          onCollapse={(collapsed) =>
                            void zen.dockResearch({
                              thread: null,
                              project: { projectId: dock.project.projectId },
                              width: dock.width,
                              collapsed,
                            })
                          }
                          onUndock={() => void zen.dockResearch({ thread: null })}
                        />
                      </Suspense>
                    );
                  }
                  // The dock shows the bound thread's own browsing context. Zen
                  // holds no browser client of its own; it hands over the binding
                  // and the shell's client, and the server decides what that
                  // thread's context may reach.
                  if (browserAutomationClient === undefined) return undefined;
                  return (
                    <Suspense fallback={null}>
                      <ZenResearchDock
                        client={browserAutomationClient}
                        dock={dock}
                        {...(threadTitle === undefined ? {} : { threadTitle })}
                        {...(props.hostBridge === undefined
                          ? {}
                          : { hostBridge: props.hostBridge })}
                        serverUrl={serverUrl}
                        {...(windowCapability === undefined
                          ? {}
                          : { windowCapability: windowCapability })}
                        onCollapse={(collapsed) =>
                          void zen.dockResearch({
                            thread: {
                              threadId:
                                dock.sourceContext.threadKind === THREAD_ROUTE.checkout
                                  ? decodeThreadId(String(dock.sourceContext.threadId))
                                  : decodeThreadId(String(dock.sourceContext.threadId)),
                              mode:
                                dock.sourceContext.threadKind === THREAD_ROUTE.checkout
                                  ? THREAD_ROUTE.checkout
                                  : THREAD_ROUTE.folder,
                            },
                            width: dock.width,
                            collapsed,
                          })
                        }
                        onUndock={() => void zen.dockResearch({ thread: null })}
                      />
                    </Suspense>
                  );
                }}
                spacesBusy={zen.panelBusy}
                onAddSpace={(name) => void zen.addSpace(name)}
                onRemoveSpace={(spaceId) => void zen.removeSpace(spaceId)}
                onRenameSpace={(spaceId, name) => void zen.renameSpace(spaceId, name)}
                onShowSpace={(spaceId) => void zen.showSpace(spaceId)}
                {...(zen.ownPicture === undefined ? {} : { ownPicture: zen.ownPicture })}
                {...(zen.backgroundObjectUrl === undefined
                  ? {}
                  : { backgroundImageUrl: zen.backgroundObjectUrl })}
                backgroundStatus={zen.backgroundStatus}
                assistantOpen={zen.assistantOpen}
                barCollapsed={zen.barCollapsed}
                {...(zen.message === undefined ? {} : { message: zen.message })}
                onDismissMessage={zen.dismissMessage}
                panelBusy={zen.panelBusy}
                threadEntries={zen.threadEntries}
                waitingThreadAsks={waitingThreadAsks}
                threadPickerOpen={zen.threadPickerOpen}
                threadQuery={zen.threadQuery}
                onAddTimer={(durationMs) => void zen.addTimer(durationMs)}
                onAddBrowser={actions.addZenBrowser}
                onLoadThreads={() => void zen.refreshThreads("")}
                {...(zenProjectTerminalTarget === undefined
                  ? {}
                  : { projectTerminalTarget: zenProjectTerminalTarget })}
                onAddProjectTerminal={(projectId) => void startProjectTerminal(projectId)}
                onPickUpProjectTerminal={(projectId, terminalId) =>
                  void zen.pinProjectTerminal({ projectId, terminalId })
                }
                readProjectShells={readProjectShells}
                {...(zenProjectBrowserTarget === undefined
                  ? {}
                  : { projectBrowserTarget: zenProjectBrowserTarget })}
                onAddProjectBrowser={(projectId) =>
                  void zen.dockResearch({ thread: null, project: { projectId } })
                }
                renderProjectTerminal={({ element, activity }) => (
                  <Suspense fallback={null}>
                    <ZenProjectTerminalCard
                      client={projectTerminalClient}
                      live={activity.activity === "live"}
                      onRestart={async () => {
                        // The new shell is pinned before the ended one's card
                        // goes, so a refused start leaves the card as it was. A
                        // provider card asks for its program again, which the
                        // host decides afresh.
                        const started = await startProjectTerminal(
                          element.projectId,
                          undefined,
                          element.program,
                        );
                        if (started === undefined) return false;
                        await zen.removeElement(element.elementId);
                        return true;
                      }}
                      projectId={element.projectId}
                      {...(startedHere.current.has(String(element.terminalId))
                        ? {
                            startedHere: true,
                            onStartDrawn: () =>
                              startedHere.current.delete(String(element.terminalId)),
                          }
                        : {})}
                      terminalId={element.terminalId}
                      {...(element.program === "provider"
                        ? {
                            // Named from what the card recorded at pinning,
                            // never from the window's current Work task, which
                            // may use another provider by now.
                            providerProgramName: element.programName ?? "The thread's provider",
                          }
                        : {})}
                      {...(props.workProviderTerminal === undefined ||
                      String(props.workProviderTerminal.projectId) !== String(element.projectId)
                        ? {}
                        : {
                            onOpenProviderTerminal: {
                              name: props.workProviderTerminal.name,
                              open: () =>
                                void startProjectTerminal(element.projectId, undefined, "provider"),
                            },
                          })}
                    />
                  </Suspense>
                )}
                onAddTerminal={(sourceContext) => {
                  void actions.addZenTerminal(sourceContext);
                }}
                canAddTerminal={canAddTerminal}
                onPinThread={(catalogRef) => void zen.pinThread(catalogRef)}
                {...(props.onOpenThread === undefined
                  ? {}
                  : {
                      onOpenThread: ({ threadId, title, mode, projectId }) =>
                        props.onOpenThread?.({
                          threadId: String(threadId),
                          title,
                          mode,
                          ...(projectId === null ? {} : { projectId: String(projectId) }),
                        }),
                    })}
                onCloseAssistant={() => zen.setAssistantOpen(false)}
                onCloseThreadPicker={() => zen.setThreadPickerOpen(false)}
                renderLiveThread={(input) =>
                  resolveZenLiveThreadCard({
                    ...input,
                    clients: zenLiveThreadClients,
                  })
                }
                onCreateReference={(url, label) =>
                  void zen.createReference(url, label).catch(() => undefined)
                }
                onUploadBackground={(file) =>
                  void zen.uploadBackground(file).catch(() => undefined)
                }
                onCreateWidget={(kind) => void zen.createWidget(kind).catch(() => undefined)}
                onExit={zen.exitZen}
                onExpandBar={() => zen.setBarCollapsed(false)}
                onHideBar={() => zen.setBarCollapsed(true)}
                navigatorAssistant={navigatorAssistant}
                {...(props.navigatorConversation === undefined
                  ? {}
                  : { navigatorConversation: props.navigatorConversation })}
                navigatorLead={props.navigatorLead}
                {...(props.onChooseNavigatorModel === undefined
                  ? {}
                  : { onChooseNavigatorModel: props.onChooseNavigatorModel })}
                onAssistantTurn={() => zen.refreshAssistant()}
                onOpenAssistant={() => zen.openAssistant()}
                onOpenSettings={(target) => void actions.openSettings(target)}
                onOpenThreads={(query) => void zen.openThreads(query)}
                onAddChecklistItem={zen.addChecklistItem}
                onRemoveElement={(elementId) => void zen.removeElement(elementId)}
                onRemoveChecklistItem={zen.removeChecklistItem}
                onReorderChecklistItem={zen.reorderChecklistItem}
                onSaveNotes={zen.saveNotes}
                onTimerAction={(elementId, action, durationMs) =>
                  void zen.timerAction(elementId, action, durationMs)
                }
                onRefreshTimers={() => void zen.refreshTimers()}
                onSetChecklistItemCompleted={zen.setChecklistItemCompleted}
                onUpdateAppearance={(appearance) => void zen.updateAppearance(appearance)}
                onUpdateElement={(element) => zen.updateElement(element)}
                onSetLayout={(layout) => zen.setLayout(layout)}
                onUpdateViewport={(viewport) => void zen.updateViewport(viewport)}
                space={zen.space}
              />
            </Suspense>
          </ThemeSettingsProvider>
        )
      }
    >
      {props.children}
    </ZenRoot>
  );
});
