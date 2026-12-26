import type { MobileSiteEnd } from "@octant/client-runtime/mobile-site-forwarder";

/** Every word the phone says about opening a site that runs on a paired computer. */
export const SITES_COPY = {
  open: "Open",
  opening: "Opening…",
  openLabel: (server: string, host: string) => `Open ${server} on ${host}`,
  // The computer's own words for the same two rows.
  startedElsewhere: (host: string) =>
    `Octant didn't start this server, so it opens only on ${host}.`,
  limits: "Links to localhost inside the page won't load. Live reload works.",

  address: (port: number, path: string) => `localhost:${port}${path}`,
  onHost: (host: string) => `On ${host}`,
  addressLabel: (address: string, host: string) => `${address} on ${host}`,
  pageLabel: (address: string) => `Page from ${address}`,
  close: "Close page",
  back: "Back",
  reload: "Reload page",
  loading: "Loading",
  fullScreen: "Show full screen",
  besideThread: "Show beside the thread",

  opened: (address: string, host: string) => `Opened ${address} from ${host}`,
  outsideAsk: (address: string) =>
    `This page wants to open ${address} outside Octant. Leaving Octant closes the page.`,
  outsideOpen: "Open outside",
  outsideStay: "Stay here",
  outsideFailed: "The phone couldn't open that address.",
  otherLocal: (address: string, host: string) =>
    `${address} is another server on ${host}. If Octant started it, open it from Local servers.`,

  openAgain: "Open again",
  loadFailed: "The phone couldn't load the page.",
  pageStopped: "The page stopped, so it was closed. Open it again to go on.",
  leftOpen: "The page closed because you left Octant.",

  needsNewApp: "Opening a site needs a newer version of this app.",
  noPort: "The phone couldn't open the page. Try again.",
  notPaired: (host: string) => `This phone is no longer paired with ${host}. Pair it again.`,
  notPinned: (host: string) =>
    `This phone's pairing with ${host} can't carry a site. Pair it again from Settings on ${host}.`,
  revoked: (host: string) =>
    `${host} no longer lets this phone open sites. Check this phone in Settings there.`,
  notDirect: (host: string) =>
    `Can't reach ${host} directly. A site opens only on the same network or over Tailscale, not through Octant Connect or a hub.`,
  hostBusy: (host: string) =>
    `${host} is busy with other requests from this phone. Try again in a moment.`,

  page: {
    notOpened: "This page isn't open in Octant. Open it from the thread again.",
    unreadable: "Octant couldn't read what the page asked for.",
    otherSite: "Another site tried to use this page, so Octant refused it.",
    serviceWorker: "Octant doesn't let a page keep running after you close it.",
    download: (host: string) => `This file can't be shown here. Open it on ${host}.`,
    uploadTooLarge: "This upload is over 8 MB, the most a page opened here can send.",
    busy: "The page asked for too much at once. Reload it.",
    unreachable: (host: string) =>
      `Can't reach ${host}. Check that it's on and that this phone is on the same network or Tailscale.`,
    serverSilent: (host: string) =>
      `The server on ${host} didn't answer. It may still be starting. Reload the page.`,
  },
  ended: (host: string): Readonly<Record<MobileSiteEnd, string>> => ({
    "server-stopped": `The server stopped, or ${host} no longer shares it with this phone.`,
    "access-ended": `${host} ended this phone's access to the page.`,
    "port-closed": "The phone closed the page.",
  }),
} as const;
