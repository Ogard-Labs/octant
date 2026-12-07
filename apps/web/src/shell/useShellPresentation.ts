import type { AppReleaseRing } from "@octant/contracts/app-updates";
import { SidebarBackgroundListResult, SidebarBackgroundMetadata } from "@octant/contracts/theme";
import { decodeHostAnswer } from "@octant/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { BackgroundImageLibrary } from "../settings/AppBackgroundSettings";
import { isApplePlatform, type PlatformNavigator } from "../platform";
import type { GlassRefusalReason, OctantHostBridge, ResolvedSidebarMaterial } from "./hostBridge";

export function useResolvedMaterial(
  preference: "opaque" | "system",
  hostBridge: OctantHostBridge | undefined,
): ResolvedSidebarMaterial {
  const [material, setMaterial] = useState<ResolvedSidebarMaterial>("opaque");
  useEffect(() => {
    if (hostBridge === undefined) {
      // A browser has no native material behind the page, so Glass has
      // nothing to show: the frame and the sheet at the Tint's opacity are
      // just the page colour, and the sidebar loses the colour its theme
      // gives it. Only a host that resolved the material turns Glass on.
      setMaterial("opaque");
      return;
    }
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    setMaterial("opaque");
    if (preference === "system") {
      unsubscribe = hostBridge.subscribeResolvedMaterial((resolved) => {
        setMaterial(resolved === "translucent" ? "translucent" : "opaque");
      });
    }
    let preferenceRequest: Promise<void>;
    try {
      preferenceRequest = Promise.resolve(hostBridge.setSidebarMaterialPreference(preference));
    } catch {
      preferenceRequest = Promise.reject(new Error("Window appearance preference request failed."));
    }
    void preferenceRequest.catch(() => {
      unsubscribe?.();
      unsubscribe = undefined;
      if (!disposed) setMaterial("opaque");
    });
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, [hostBridge, preference]);
  return material;
}

/**
 * Tell the host whether it may check for updates on its own.
 *
 * The preference is persisted with the rest of the shell settings, and the host
 * process starts with automatic checks off, so this is what turns them on. That
 * ordering is deliberate: a host that defaulted to on would check once on every
 * launch before it learned the person had said not to.
 */
export function useAutomaticUpdateCheckSync(
  hostBridge:
    | Pick<OctantHostBridge, "appUpdatePreferenceScope" | "setAutomaticAppUpdateChecks">
    | undefined,
  automaticUpdateChecks: boolean | undefined,
): void {
  const setAutomatic = hostBridge?.setAutomaticAppUpdateChecks;
  useEffect(() => {
    if (
      hostBridge?.appUpdatePreferenceScope === "local" ||
      setAutomatic === undefined ||
      automaticUpdateChecks === undefined
    )
      return;
    void setAutomatic(automaticUpdateChecks).catch(() => undefined);
  }, [automaticUpdateChecks, setAutomatic, hostBridge?.appUpdatePreferenceScope]);
}

/**
 * Tell the desktop app whether its quit shortcut needs a second press.
 *
 * The app starts guarded and learns the person's choice here, once settings
 * have loaded: a quit that arrives before then is the guarded one.
 */
export function useQuitShortcutSecondPressSync(
  hostBridge: Pick<OctantHostBridge, "setQuitShortcutSecondPress"> | undefined,
  needsSecondPress: boolean | undefined,
): void {
  const report = hostBridge?.setQuitShortcutSecondPress;
  useEffect(() => {
    if (report === undefined || needsSecondPress === undefined) return;
    report(needsSecondPress);
  }, [needsSecondPress, report]);
}

/**
 * Tell the host which release ring to follow, but only once someone has said.
 *
 * An unset preference is left unsent rather than resolved to a default here.
 * The host already follows the ring its own version says it was built on, and
 * a renderer that answered "stable" on behalf of someone who never chose would
 * move every preview install onto stable the first time settings loaded.
 */
export function useReleaseRingSync(
  hostBridge: Pick<OctantHostBridge, "appUpdatePreferenceScope" | "setAppUpdateRing"> | undefined,
  releaseRing: AppReleaseRing | undefined,
): void {
  const setRing = hostBridge?.setAppUpdateRing;
  useEffect(() => {
    if (
      hostBridge?.appUpdatePreferenceScope === "local" ||
      setRing === undefined ||
      releaseRing === undefined
    )
      return;
    void setRing(releaseRing).catch(() => undefined);
  }, [releaseRing, setRing, hostBridge?.appUpdatePreferenceScope]);
}

/**
 * Whether the host says a native window material (glass, vibrancy or Mica) is
 * applied right now. False on remote clients and on hosts that never report
 * it, so the native wash only relaxes when something is genuinely frosting the
 * desktop behind the window.
 */
export function useHostReportedSidebarVibrancy(hostBridge: OctantHostBridge | undefined): boolean {
  const [active, setActive] = useState(false);
  useEffect(() => {
    setActive(false);
    if (hostBridge === undefined || hostBridge.subscribeResolvedSidebarVibrancy === undefined) {
      return;
    }
    const unsubscribe = hostBridge.subscribeResolvedSidebarVibrancy((vibrancy) => {
      setActive(vibrancy !== null);
    });
    return () => {
      unsubscribe();
    };
  }, [hostBridge]);
  return active;
}

/**
 * Why the host will not draw Glass right now, or null when it has no objection
 * (or has said nothing yet, which a host that never reports it keeps).
 */
export function useHostReportedGlassRefusal(
  hostBridge: OctantHostBridge | undefined,
): GlassRefusalReason | null {
  const [refusal, setRefusal] = useState<GlassRefusalReason | null>(null);
  useEffect(() => {
    setRefusal(null);
    if (hostBridge === undefined || hostBridge.subscribeResolvedGlassRefusal === undefined) return;
    return hostBridge.subscribeResolvedGlassRefusal(setRefusal);
  }, [hostBridge]);
  return refusal;
}

/**
 * The sentence Settings shows beside the Glass control while Glass is
 * chosen but the window is opaque. It always names the reason.
 */
export function glassOffNote(
  refusal: GlassRefusalReason | null,
  hostPresent: boolean,
  navigatorLike: PlatformNavigator | undefined = globalThis.navigator,
): string {
  if (!hostPresent) {
    return "Transparency is off because a browser window has no translucent material.";
  }
  const apple = isApplePlatform(navigatorLike);
  const windows = !apple && isWindowsPlatform(navigatorLike);
  switch (refusal) {
    case "unsupported-platform":
      return "Transparency is off because this system has no translucent window material.";
    case "reduced-transparency":
      return apple
        ? "Transparency is off because macOS Reduce transparency is on."
        : windows
          ? "Transparency is off because Windows transparency effects are off."
          : "Transparency is off because system reduced transparency is on.";
    case "increased-contrast":
      return apple
        ? "Transparency is off because macOS Increase contrast is on."
        : windows
          ? "Transparency is off because Windows high contrast is on."
          : "Transparency is off because system high contrast is on.";
    case "thermal-pressure":
      return apple
        ? "Transparency is off because this Mac is under thermal pressure."
        : "Transparency is off because this computer is under thermal pressure.";
    case null:
      return "Transparency is off because the desktop app has not applied it yet.";
  }
}

function isWindowsPlatform(navigatorLike: PlatformNavigator | undefined): boolean {
  const reported = navigatorLike?.userAgentData?.platform || navigatorLike?.platform || "";
  return /^win/i.test(reported);
}

/**
 * Whether the host window is in macOS full screen. A full-screen window has no
 * titlebar or traffic lights, so the hidden-inset strip the renderer reserves
 * for them would be dead space there. False on hosts that never report it.
 */
export function useHostFullScreen(hostBridge: OctantHostBridge | undefined): boolean {
  const [fullScreen, setFullScreen] = useState(false);
  useEffect(() => {
    setFullScreen(false);
    if (hostBridge?.subscribeWindowFullScreen === undefined) return;
    return hostBridge.subscribeWindowFullScreen(setFullScreen);
  }, [hostBridge]);
  return fullScreen;
}

/**
 * Whether the desktop window is the one in front. A browser tab, or a host
 * that does not say, counts as in front: nothing there is ever greyed.
 */
export function useHostWindowActive(hostBridge: OctantHostBridge | undefined): boolean {
  const [active, setActive] = useState(true);
  useEffect(() => {
    setActive(true);
    if (hostBridge?.subscribeWindowActive === undefined) return;
    return hostBridge.subscribeWindowActive(setActive);
  }, [hostBridge]);
  return active;
}

export function useSidebarVibrancySupported(hostBridge: OctantHostBridge | undefined): boolean {
  const [supported, setSupported] = useState(false);
  useEffect(() => {
    if (hostBridge === undefined || hostBridge.getHostCapabilities === undefined) {
      setSupported(false);
      return;
    }
    let disposed = false;
    const result = hostBridge.getHostCapabilities();
    if (result instanceof Promise) {
      result
        .then((capabilities) => {
          if (!disposed) setSupported(capabilities.sidebarVibrancySupported);
        })
        .catch(() => {
          if (!disposed) setSupported(false);
        });
    } else {
      setSupported(result.sidebarVibrancySupported);
    }
    return () => {
      disposed = true;
    };
  }, [hostBridge]);
  return supported;
}

export function useSidebarBackgroundFetcher(
  serverUrl: string,
  windowCapability: string | undefined,
): (backgroundId: string) => Promise<Blob> {
  return useCallback(
    async (backgroundId: string) => {
      const headers: Record<string, string> = {};
      if (windowCapability !== undefined) {
        headers["x-octant-window-capability"] = windowCapability;
      }
      // `new URL` absorbs a trailing slash on the server URL; string joining
      // produced `//api/...`, which no route claims.
      // Do not follow redirects: a 302 from the judged URL onto non-loopback
      // HTTP would forward x-octant-window-capability in plaintext.
      const response = await fetch(
        new URL(`/api/theme/sidebar-backgrounds/${backgroundId}`, serverUrl),
        { headers, redirect: "error" },
      );
      if (!response.ok) {
        throw new Error(`Sidebar background fetch failed: ${response.status}`);
      }
      return response.blob();
    },
    [serverUrl, windowCapability],
  );
}

export function useSidebarVibrancyModeSync(
  hostBridge: OctantHostBridge | undefined,
  vibrancyMode: "off" | "subtle" | "strong",
  supported: boolean,
): void {
  useEffect(() => {
    if (hostBridge === undefined || hostBridge.setSidebarVibrancyMode === undefined || !supported) {
      return;
    }
    void Promise.resolve(hostBridge.setSidebarVibrancyMode(vibrancyMode)).catch(() => {
      // Host may reject unsupported modes; ignore silently.
    });
  }, [hostBridge, vibrancyMode, supported]);
}

export function useNarrowViewport(): boolean {
  return useViewportMatch("(max-width: 960px)");
}

/**
 * At phone width the sidebar stops sharing the row and becomes a drawer over
 * the page (shell.css, 680px), so it opens and closes on its own terms.
 */
export function useSidebarDrawerViewport(): boolean {
  return useViewportMatch("(max-width: 680px)");
}

/**
 * Whether Navigator's own panel fits at the window's right edge: the rail, the
 * sidebar at its 280px default, a thread at its 560px minimum and the panel,
 * which is 358px at this width. A narrower window opens Navigator as the
 * popover instead of squeezing the thread under its minimum.
 */
export function useNavigatorPanelViewport(): boolean {
  return useViewportMatch("(min-width: 1280px)");
}

function useViewportMatch(query: string): boolean {
  const [narrow, setNarrow] = useState(() =>
    typeof window.matchMedia === "function" ? window.matchMedia(query).matches : false,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(query);
    const update = () => setNarrow(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return narrow;
}

const SIDEBAR_COLLAPSED_STORAGE_KEY = "octant.shell.sidebar-collapsed.v1";

export function readSidebarCollapsed(scope: { readonly localStorage?: Storage }): boolean {
  try {
    return scope.localStorage?.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeSidebarCollapsed(
  scope: { readonly localStorage?: Storage },
  collapsed: boolean,
) {
  try {
    if (collapsed) scope.localStorage?.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, "true");
    else scope.localStorage?.removeItem(SIDEBAR_COLLAPSED_STORAGE_KEY);
  } catch {
    // Presentation persistence is best-effort.
  }
}

export const MIN_BOTTOM_PANEL_HEIGHT = 160;
export const MAX_BOTTOM_PANEL_HEIGHT = 640;
export const DEFAULT_BOTTOM_PANEL_HEIGHT = 260;

export interface BottomPanelPresentation {
  readonly open: boolean;
  readonly height: number;
}

function bottomPanelStorageKey(windowId: string): string {
  return `octant.shell.bottom-panel.${windowId}.v1`;
}

export function readBottomPanelPresentation(
  scope: { readonly localStorage?: Storage },
  windowId: string,
): BottomPanelPresentation {
  try {
    const raw = scope.localStorage?.getItem(bottomPanelStorageKey(windowId));
    if (raw === undefined || raw === null) {
      return { open: false, height: DEFAULT_BOTTOM_PANEL_HEIGHT };
    }
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object") {
      return { open: false, height: DEFAULT_BOTTOM_PANEL_HEIGHT };
    }
    const candidate = parsed as { readonly open?: unknown; readonly height?: unknown };
    return {
      open: candidate.open === true,
      height: clampBottomPanelHeight(candidate.height),
    };
  } catch {
    return { open: false, height: DEFAULT_BOTTOM_PANEL_HEIGHT };
  }
}

export function writeBottomPanelPresentation(
  scope: { readonly localStorage?: Storage },
  windowId: string,
  presentation: BottomPanelPresentation,
): void {
  try {
    scope.localStorage?.setItem(
      bottomPanelStorageKey(windowId),
      JSON.stringify({
        open: presentation.open,
        height: clampBottomPanelHeight(presentation.height),
      }),
    );
  } catch {
    // Presentation persistence is best-effort.
  }
}

function clampBottomPanelHeight(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_BOTTOM_PANEL_HEIGHT;
  return Math.min(MAX_BOTTOM_PANEL_HEIGHT, Math.max(MIN_BOTTOM_PANEL_HEIGHT, Math.round(value)));
}

/** Whether the OS asked for reduced motion; the welcome ground holds still when it did. */
export function usePrefersReducedMotion(): boolean {
  const query = "(prefers-reduced-motion: reduce)";
  const [matches, setMatches] = useState(() =>
    typeof window.matchMedia === "function" ? window.matchMedia(query).matches : false,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return matches;
}

/**
 * The host's background image library behind the window's authority. The
 * sidebar and the welcome screen share it: one upload can serve either.
 */
export function useBackgroundImageLibrary(
  serverUrl: string,
  windowCapability: string | undefined,
  fetcher: (backgroundId: string) => Promise<Blob>,
): BackgroundImageLibrary {
  return useMemo(() => {
    const headers = (extra: Record<string, string> = {}): Record<string, string> =>
      windowCapability === undefined
        ? extra
        : { ...extra, "x-octant-window-capability": windowCapability };
    const collection = new URL("/api/theme/sidebar-backgrounds", serverUrl);
    return {
      fetch: fetcher,
      list: async () => {
        // Same redirect refusal as the sidebar fetcher: the capability header
        // must not follow a hop onto a host the launch parser never judged.
        const response = await fetch(collection, { headers: headers(), redirect: "error" });
        if (!response.ok) throw new Error(`Background list failed: ${response.status}`);
        return decodeHostAnswer(SidebarBackgroundListResult)(await response.json()).backgrounds;
      },
      upload: async (file: File) => {
        const response = await fetch(collection, {
          method: "POST",
          headers: headers({
            "content-type": file.type,
            "x-octant-sidebar-background-display-name": encodeURIComponent(file.name),
          }),
          body: file,
          redirect: "error",
        });
        if (!response.ok) {
          const body: unknown = await response.json().catch(() => undefined);
          const message =
            typeof body === "object" && body !== null && "message" in body
              ? String((body as { message: unknown }).message)
              : `The photo could not be uploaded (${response.status}).`;
          throw new Error(message);
        }
        return decodeHostAnswer(SidebarBackgroundMetadata)(await response.json());
      },
      remove: async (backgroundId: string) => {
        const response = await fetch(
          new URL(`/api/theme/sidebar-backgrounds/${encodeURIComponent(backgroundId)}`, serverUrl),
          { method: "DELETE", headers: headers(), redirect: "error" },
        );
        if (response.ok) return;
        const body: unknown = await response.json().catch(() => undefined);
        throw new Error(
          typeof body === "object" && body !== null && "message" in body
            ? String((body as { message: unknown }).message)
            : `The photo could not be removed (${String(response.status)}).`,
        );
      },
    };
  }, [fetcher, serverUrl, windowCapability]);
}
