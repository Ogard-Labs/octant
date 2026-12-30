import type { MobileSiteEnd } from "@octant/client-runtime/mobile-site-forwarder";
import { t } from "../language/translate";

/** Every word the phone says about opening a site that runs on a paired computer. */
export const SITES_COPY = {
  open: t("Open"),
  opening: t("Opening…"),
  openLabel: (server: string, host: string) => t`Open ${server} on ${host}`,
  // The computer's own words for the same two rows.
  startedElsewhere: (host: string) =>
    t`Octant didn't start this server, so it opens only on ${host}.`,
  limits: t("Links to localhost inside the page won't load. Live reload works."),

  address: (port: number, path: string) => t`localhost:${port}${path}`,
  onHost: (host: string) => t`On ${host}`,
  addressLabel: (address: string, host: string) => t`${address} on ${host}`,
  pageLabel: (address: string) => t`Page from ${address}`,
  close: t("Close page"),
  back: t("Back"),
  reload: t("Reload page"),
  loading: t("Loading"),
  fullScreen: t("Show full screen"),
  besideThread: t("Show beside the thread"),

  opened: (address: string, host: string) => t`Opened ${address} from ${host}`,
  outsideAsk: (address: string) =>
    t`This page wants to open ${address} outside Octant. Leaving Octant closes the page.`,
  outsideOpen: t("Open outside"),
  outsideStay: t("Stay here"),
  outsideFailed: t("The phone couldn't open that address."),
  otherLocal: (address: string, host: string) =>
    t`${address} is another server on ${host}. If Octant started it, open it from Local servers.`,

  openAgain: t("Open again"),
  loadFailed: t("The phone couldn't load the page."),
  pageStopped: t("The page stopped, so it was closed. Open it again to go on."),
  leftOpen: t("The page closed because you left Octant."),

  needsNewApp: t("Opening a site needs a newer version of this app."),
  noPort: t("The phone couldn't open the page. Try again."),
  notPaired: (host: string) => t`This phone is no longer paired with ${host}. Pair it again.`,
  notPinned: (host: string) =>
    t`This phone's pairing with ${host} can't carry a site. Pair it again from Settings on ${host}.`,
  revoked: (host: string) =>
    t`${host} no longer lets this phone open sites. Check this phone in Settings there.`,
  notDirect: (host: string) =>
    t`Can't reach ${host} directly. A site opens only on the same network or over Tailscale, not through Octant Connect or a relay.`,
  hostBusy: (host: string) =>
    t`${host} is busy with other requests from this phone. Try again in a moment.`,

  page: {
    notOpened: t("This page isn't open in Octant. Open it from the thread again."),
    unreadable: t("Octant couldn't read what the page asked for."),
    otherSite: t("Another site tried to use this page, so Octant refused it."),
    serviceWorker: t("Octant doesn't let a page keep running after you close it."),
    download: (host: string) => t`This file can't be shown here. Open it on ${host}.`,
    uploadTooLarge: t("This upload is over 8 MB, the most a page opened here can send."),
    busy: t("The page asked for too much at once. Reload it."),
    unreachable: (host: string) =>
      t`Can't reach ${host}. Check that it's on and that this phone is on the same network or Tailscale.`,
    serverSilent: (host: string) =>
      t`The server on ${host} didn't answer. It may still be starting. Reload the page.`,
  },
  ended: (host: string): Readonly<Record<MobileSiteEnd, string>> => ({
    "server-stopped": t`The server stopped, or ${host} no longer shares it with this phone.`,
    "access-ended": t`${host} ended this phone's access to the page.`,
    "port-closed": t("The phone closed the page."),
  }),
} as const;
