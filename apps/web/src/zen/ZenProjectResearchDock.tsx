import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import "../styles/zen.css";
import "../styles/zen-surface.css";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import { useBrowserAccountProfiles } from "../browser/useBrowserAccountProfiles";
import { browserProfileFromChoice, storedBrowserProfile } from "@octant/domain";
import type { ProjectBrowserClient } from "@octant/client-runtime/project-browser-client";
import type {
  BrowserProfileChoice,
  ProjectBrowserResult,
  ProjectBrowserView,
} from "@octant/contracts/project-browser";
import type { ZenProjectResearchDock as ZenProjectResearchDockBinding } from "@octant/contracts/zen";
import { ArrowLeft, ArrowRight, Minus, Globe, RotateCw, ShieldCheck, X } from "../ui/icons";
import { useCallback, useEffect, useState } from "react";
import { normalizeBrowserUrl } from "../browser/browserNavigation";
import { RENDERER_OVERLAY_SELECTOR } from "../browser/rendererOverlaySelector";
import { useNativeBrowserSurface } from "../browser/useNativeBrowserSurface";
import type { OctantHostBridge } from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { BrowserCookieImportDialog } from "../browser/BrowserCookieImportDialog";
import { BrowserProfileControl } from "../browser/BrowserProfileControl";
import {
  OWN_PAGE_TAB,
  ProjectAgentPageStrip,
  ProjectAgentPageView,
  useProjectAgentPages,
} from "../browser/ProjectAgentPages";
import { BrowserExtensionsButton } from "../browser/BrowserExtensionsButton";
import {
  browserProfileLabel,
  readRememberedProfileChoice,
  webHostnameOf,
  writeRememberedProfileChoice,
} from "../browser/browserProfileCopy";

/** How often a headless page's picture is refreshed while the dock is open. */
const PICTURE_INTERVAL_MS = 1_500;

export interface ZenProjectResearchDockProps {
  readonly client: ProjectBrowserClient;
  readonly hostBridge?: OctantHostBridge;
  /** The dock as the space holds it: which Project's own browser it shows. */
  readonly dock: ZenProjectResearchDockBinding;
  /** Opens the thread that owns an agent page the strip lists. */
  readonly onOpenThread?: (threadId: string, title: string, mode: FolderBoundRoute) => void;
  readonly onCollapse: (collapsed: boolean) => void;
  readonly onUndock: () => void;
}

/**
 * A Project's own browser docked to the edge of a focus zone space.
 *
 * The page is the person's: it lives in an isolated context the host keeps
 * for this window and Project, apart from every thread's browsing context,
 * and no agent can see or act in it. On the desktop app the page is a live
 * native view; elsewhere the host drives a headless page and this dock shows
 * its picture. Every address the person opens goes through the host, which
 * decides whether this window still holds the Project.
 *
 * Beside the person's page, a tab strip lists the live pages of this Project's
 * threads, each named for the thread that owns it. Choosing one shows that
 * thread's own picture of it, read-only; the agent in that thread still alone
 * drives it.
 */
export function ZenProjectResearchDock(props: ZenProjectResearchDockProps) {
  const { client } = props;
  const projectId = props.dock.project.projectId;
  const [view, setView] = useState<ProjectBrowserView>();
  const [address, setAddress] = useState("https://");
  const [message, setMessage] = useState<string>();
  const [opening, setOpening] = useState(false);
  const [importingCookies, setImportingCookies] = useState(false);
  const [nativeSupported, setNativeSupported] = useState<boolean>();
  const accounts = useBrowserAccountProfiles(client, nativeSupported === true);
  // Where the next page keeps its site data; remembered per Project in this
  // renderer, and applied only to pages the person opens.
  const [profileChoice, setProfileChoice] = useState<BrowserProfileChoice>(() =>
    readRememberedProfileChoice(String(projectId)),
  );
  const [selected, setSelected] = useState(OWN_PAGE_TAB);
  const agentPages = useProjectAgentPages({
    client,
    projectId,
    mode: props.dock.project.mode,
    enabled: !props.dock.collapsed,
  });
  // A page that closed while it was selected leaves the person on their own.
  const agentPage = agentPages.find((candidate) => String(candidate.threadId) === selected);
  const context = view?.context;
  const active = context?.state === "active";
  const native = active && context?.presentation === "native-live";

  const adopt = useCallback((result: ProjectBrowserResult): boolean => {
    if (result.kind === "project-browser-refused") {
      setMessage(result.message);
      if (result.reason === "authority-revoked") setView(undefined);
      return false;
    }
    setView(result.browser);
    setMessage(undefined);
    return true;
  }, []);

  useEffect(() => {
    let current = true;
    void Promise.resolve(props.hostBridge?.getHostCapabilities?.()).then((capabilities) => {
      if (current) setNativeSupported(capabilities?.liveBrowserSupported === true);
    });
    return () => {
      current = false;
    };
  }, [props.hostBridge]);

  // Pick up a page this window already has open for the Project, and keep a
  // headless page's picture current while it is on screen.
  useEffect(() => {
    if (props.dock.collapsed) return;
    const controller = new AbortController();
    const read = () =>
      client
        .execute({ kind: "current", projectId }, controller.signal)
        .then((result) => {
          if (!controller.signal.aborted) adopt(result);
        })
        .catch(() => {
          if (!controller.signal.aborted) setMessage("This Project's browser is unavailable.");
        });
    void read();
    // Only a headless page needs its picture refreshed; a native view is live.
    const stopRefresh =
      active && !native
        ? scheduleVisibleInterval(() => void read(), PICTURE_INTERVAL_MS)
        : undefined;
    return () => {
      controller.abort();
      stopRefresh?.();
    };
  }, [active, adopt, client, native, projectId, props.dock.collapsed]);

  const surface = useNativeBrowserSurface({
    ...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge }),
    ...(context === undefined ? {} : { contextId: String(context.contextId) }),
    ...(view === undefined ? {} : { threadId: String(view.subjectId) }),
    enabled: nativeSupported === true && native && !props.dock.collapsed && agentPage === undefined,
    overlaySelector: RENDERER_OVERLAY_SELECTOR,
  });

  async function open(): Promise<void> {
    if (opening) return;
    setOpening(true);
    try {
      const target = normalizeBrowserUrl(address);
      setAddress(target);
      adopt(await openIn(target, profileChoice));
    } catch {
      setMessage("This address could not be opened.");
    } finally {
      setOpening(false);
    }
  }

  function openIn(target: string, choice: BrowserProfileChoice): Promise<ProjectBrowserResult> {
    return client.execute({
      kind: "open",
      projectId,
      url: target,
      ...(choice === "private" ? {} : { profile: choice }),
    });
  }

  /**
   * Choosing a profile opens the same address again as a new browsing context in
   * that profile; the old context closes and nothing it held carries over.
   */
  async function chooseProfile(choice: BrowserProfileChoice): Promise<void> {
    writeRememberedProfileChoice(String(projectId), choice);
    setProfileChoice(choice);
    const current = page?.url;
    if (!active || current === undefined || opening) return;
    setOpening(true);
    try {
      adopt(await openIn(current, choice));
    } catch {
      setMessage("This address could not be opened.");
    } finally {
      setOpening(false);
    }
  }

  async function signOut(): Promise<void> {
    const shown = context?.profile;
    const manage = client.manageProfiles;
    if (manage === undefined || shown === undefined || shown === "private") return;
    const profile = storedBrowserProfile(browserProfileFromChoice(shown, projectId));
    if (profile === undefined) return;
    try {
      const result = await manage.call(client, {
        kind: "clear",
        profile,
        scope: "all",
      });
      setMessage(
        result.kind === "browser-profiles-refused"
          ? result.message
          : "Signed out. Every page in this profile closed.",
      );
    } catch {
      setMessage("The profile could not be cleared.");
    }
  }

  async function close(): Promise<void> {
    await client.execute({ kind: "stop", projectId }).catch(() => undefined);
  }

  async function command(kind: "back" | "forward" | "reload"): Promise<void> {
    if (context === undefined || view === undefined) return;
    await props.hostBridge
      ?.commandBrowserSurface?.({
        contextId: String(context.contextId),
        threadId: String(view.subjectId),
        command: kind,
      })
      .catch(() => setMessage("The page did not answer."));
  }

  if (props.dock.collapsed) {
    return (
      <aside
        aria-label="Project browser"
        className="zen-bar octant-glass zen-research zen-research--collapsed window-no-drag"
      >
        <OctantButton
          aria-label="Restore Project browser"
          onClick={() => props.onCollapse(false)}
          size="sm"
          type="button"
          variant="ghost"
        >
          <Globe aria-hidden="true" size={16} />
          Browser
        </OctantButton>
      </aside>
    );
  }

  const page = view?.page;
  const addressBar = (
    <form
      className="zen-research__chrome"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void open();
      }}
    >
      {native ? (
        <>
          <OctantButton
            size="icon"
            aria-label="Back"
            disabled={surface.state?.canGoBack !== true}
            onClick={() => void command("back")}
            type="button"
            variant="ghost"
          >
            <ArrowLeft aria-hidden="true" size={16} />
          </OctantButton>
          <OctantButton
            size="icon"
            aria-label="Forward"
            disabled={surface.state?.canGoForward !== true}
            onClick={() => void command("forward")}
            type="button"
            variant="ghost"
          >
            <ArrowRight aria-hidden="true" size={16} />
          </OctantButton>
          <OctantButton
            size="icon"
            aria-label="Reload"
            onClick={() => void command("reload")}
            type="button"
            variant="ghost"
          >
            <RotateCw aria-hidden="true" size={16} />
          </OctantButton>
        </>
      ) : null}
      <BrowserProfileControl
        accounts={accounts}
        disabled={opening}
        onChange={(choice) => void chooseProfile(choice)}
        profile={active ? (context?.profile ?? "private") : profileChoice}
        projectProfileAvailable
        signedInPagesAvailable={nativeSupported === true}
        {...(client.manageProfiles !== undefined && nativeSupported === true
          ? { onImportCookies: () => setImportingCookies(true) }
          : {})}
        {...(client.manageProfiles === undefined ? {} : { onSignOut: () => signOut() })}
      />
      {native && active && context?.profile !== undefined && context.profile !== "private" ? (
        <BrowserExtensionsButton
          agentDriving={false}
          client={client}
          hostBridge={props.hostBridge}
          profile={storedBrowserProfile(browserProfileFromChoice(context.profile, projectId))}
          refreshKey={String(context.contextId)}
        />
      ) : null}
      <OctantInput
        aria-label="Project browser address"
        className="zen-research__address-input"
        onChange={(event) => setAddress(event.target.value)}
        spellCheck={false}
        type="text"
        value={address}
      />
      <OctantButton disabled={opening} type="submit" variant="secondary">
        {opening ? "Opening…" : "Open"}
      </OctantButton>
    </form>
  );

  return (
    <aside
      aria-label="Project browser"
      className="zen-research octant-glass"
      style={{ width: props.dock.width }}
    >
      <header className="zen-research__header zen-el-head">
        <Globe aria-hidden="true" className="zen-el-icon" size={16} />
        <span className="zen-el-title">Browser · this Project</span>
        <OctantButton
          size="icon"
          aria-label="Minimize Project browser"
          onClick={() => props.onCollapse(true)}
          type="button"
          variant="ghost"
        >
          <Minus aria-hidden="true" size={16} />
        </OctantButton>
        <OctantButton
          size="icon"
          aria-label="Close Project browser"
          onClick={() => {
            void close();
            props.onUndock();
          }}
          type="button"
          variant="ghost"
        >
          <X aria-hidden="true" size={16} />
        </OctantButton>
      </header>
      <ProjectAgentPageStrip
        onSelect={setSelected}
        pages={agentPages}
        selected={agentPage === undefined ? OWN_PAGE_TAB : selected}
      />
      {agentPage !== undefined ? (
        <ProjectAgentPageView
          client={client}
          page={agentPage}
          {...(props.onOpenThread === undefined
            ? {}
            : {
                onOpenThread: (threadId: string, title: string) =>
                  props.onOpenThread?.(threadId, title, props.dock.project.mode),
              })}
        />
      ) : null}
      {agentPage !== undefined ? null : addressBar}
      {agentPage !== undefined ? null : !active ? (
        <div className="zen-research__empty">
          <ShieldCheck aria-hidden="true" size={16} />
          <p>Your own browser for this Project. No agent can see or use this page.</p>
        </div>
      ) : native ? (
        <div aria-label="Project page" className="zen-research__page" ref={surface.mount}>
          {surface.embedded}
          {surface.failed ? (
            <OctantAlert className="zen-research__notice" onRetry={surface.retry} tone="danger">
              <p>The page could not attach to the dock.</p>
            </OctantAlert>
          ) : null}
        </div>
      ) : (
        <div aria-label="Project page" className="zen-research__page">
          <p className="zen-research__notice" title={page?.url}>
            {page?.title === undefined || page.title === "" ? (page?.url ?? "") : page.title}
          </p>
          {page?.screenshotDataUrl === undefined ? null : (
            <img
              alt={`Picture of ${page.title ?? page.url ?? "the page"}`}
              className="zen-research__picture"
              src={page.screenshotDataUrl}
            />
          )}
        </div>
      )}
      {message === undefined ? null : (
        <OctantAlert className="zen-research__notice" tone="warning">
          {message}
        </OctantAlert>
      )}
      <OctantDialogPresence>
        {importingCookies &&
        client.manageProfiles !== undefined &&
        (active ? (context?.profile ?? "private") : profileChoice) !== "private"
          ? (() => {
              const currentChoice = active ? (context?.profile ?? "private") : profileChoice;
              const targetProfile = storedBrowserProfile(
                browserProfileFromChoice(currentChoice, projectId),
              );
              return targetProfile === undefined ? null : (
                <BrowserCookieImportDialog
                  client={client}
                  {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
                  initialSite={webHostnameOf(
                    active ? (surface.state?.url ?? page?.url) : undefined,
                  )}
                  onClose={(outcome) => {
                    setImportingCookies(false);
                    if (outcome !== undefined) {
                      setMessage(
                        active && outcome.startsWith("Imported ")
                          ? `${outcome} Reload the page to use them.`
                          : outcome,
                      );
                    }
                  }}
                  profile={{
                    profile: targetProfile,
                    label: browserProfileLabel(currentChoice, accounts),
                    sizeBytes: 0,
                  }}
                />
              );
            })()
          : null}
      </OctantDialogPresence>
    </aside>
  );
}
