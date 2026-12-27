import type { MobileSiteEnd } from "@octant/client-runtime/mobile-site-forwarder";
import type { LocalServerListener, RemoteServerGrantSource } from "@octant/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, AppState } from "react-native";
import { openSampleSite } from "../dev/mobileMockSites";
import { mobileBuildVersion } from "../session/mobileBuildVersion";
import { useMobileSession } from "../session/MobileSessionContext";
import { hapticFailure, hapticSuccess } from "../ui/haptics";
import { openSite, type OpenSite, type SiteOpening } from "./openSite";
import { sitePorts } from "./sitePorts";
import { SITES_COPY } from "./sitesCopy";
import { tShared } from "../language/translate";

export type SiteState =
  | { readonly kind: "none" }
  | { readonly kind: "opening"; readonly listener: LocalServerListener }
  | { readonly kind: "refused"; readonly listener: LocalServerListener; readonly message: string }
  | { readonly kind: "open"; readonly listener: LocalServerListener; readonly site: OpenSite }
  /** The page can be reached no more; its last place stays named until it is closed. */
  | { readonly kind: "ended"; readonly listener: LocalServerListener; readonly message: string };

export interface ThreadSites {
  readonly state: SiteState;
  readonly hostLabel: string;
  readonly open: (listener: LocalServerListener) => void;
  readonly close: () => void;
}

/**
 * The one site a thread may have open on this phone. It ends when the person
 * closes it, when the thread or its computer changes, when its panes go away,
 * and as soon as Octant leaves the front of the phone: the forwarder is a port
 * other apps on the phone could knock on while nobody looks at the page.
 */
export function useOpenSite(scope: {
  readonly hostId: string;
  readonly threadId: string;
  readonly projectId: string | undefined;
}): ThreadSites {
  const { hostId, threadId, projectId } = scope;
  const { deviceKeyStore, environment, hosts, registry } = useMobileSession();
  const host = hosts.find((each) => each.hostId === hostId);
  const hostLabel = host?.label ?? "";
  const [state, setState] = useState<SiteState>({ kind: "none" });
  const held = useRef<{ readonly abort: AbortController; site?: OpenSite } | undefined>(undefined);
  const release = useCallback(() => {
    const current = held.current;
    held.current = undefined;
    current?.abort.abort();
    current?.site?.close();
  }, []);
  const close = useCallback(() => {
    release();
    setState({ kind: "none" });
  }, [release]);
  // Another thread or computer is another place: nothing opened here belongs there.
  useEffect(() => close, [close, hostId, threadId, projectId]);

  const open = useCallback(
    (listener: LocalServerListener) => {
      if (host === undefined || projectId === undefined) return;
      release();
      const abort = new AbortController();
      const holding: { readonly abort: AbortController; site?: OpenSite } = { abort };
      held.current = holding;
      setState({ kind: "opening", listener });
      const ended = (reason: MobileSiteEnd): void => {
        if (held.current !== holding) return;
        release();
        const message = SITES_COPY.ended(host.label)[reason];
        setState({ kind: "ended", listener, message });
        hapticFailure();
        AccessibilityInfo.announceForAccessibility(tShared(message));
      };
      const opening: Promise<SiteOpening> =
        environment.kind === "mock"
          ? openSampleSite(listener.port)
          : openSite({
              ports: sitePorts,
              host,
              deviceKeyStore,
              routesFor: registry.routesFor,
              webBuildVersion: mobileBuildVersion(),
              source: {
                surface: "local-servers",
                threadId,
                projectId,
                listenerId: listener.listenerId,
              } as RemoteServerGrantSource,
              signal: abort.signal,
              onEnded: ended,
            });
      void opening
        // Reading the pairing from the phone's secure storage may fail; the person may try again.
        .catch((): SiteOpening => ({ status: "refused", message: SITES_COPY.noPort }))
        .then((answer) => {
          if (held.current !== holding) {
            if (answer.status === "opened") answer.site.close();
            return;
          }
          if (answer.status === "refused") {
            held.current = undefined;
            setState({ kind: "refused", listener, message: answer.message });
            hapticFailure();
            AccessibilityInfo.announceForAccessibility(tShared(answer.message));
            return;
          }
          holding.site = answer.site;
          setState({ kind: "open", listener, site: answer.site });
          hapticSuccess();
          AccessibilityInfo.announceForAccessibility(
            SITES_COPY.opened(SITES_COPY.address(listener.port, ""), host.label),
          );
        });
    },
    [deviceKeyStore, environment, host, projectId, registry, release, threadId],
  );

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      const current = held.current;
      if (next !== "background" || current === undefined) return;
      release();
      setState((was) =>
        was.kind === "open"
          ? { kind: "ended", listener: was.listener, message: SITES_COPY.leftOpen }
          : { kind: "none" },
      );
    });
    return () => subscription.remove();
  }, [release]);

  return { state, hostLabel, open, close };
}
