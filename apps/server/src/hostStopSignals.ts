import type { ServerLaunchConfig } from "./serverConfig";

export function installHostStopSignals(
  source: NodeJS.EventEmitter & { readonly platform: NodeJS.Platform },
  mode: ServerLaunchConfig["hostServiceMode"],
  stop: () => void,
): (stopRequested: boolean) => void {
  const linuxService = source.platform === "linux" && mode === "service";
  source.once("SIGINT", stop);
  // An upgrade can leave the previous systemd unit in place. It sends
  // SIGTERM to the host as well as the supervisor that forwards it.
  if (linuxService) source.on("SIGTERM", stop);
  else source.once("SIGTERM", stop);
  return (stopRequested) => {
    source.removeListener("SIGINT", stop);
    // The upgrade runner can stop the supervisor after the owner releases its
    // socket. Keep handling its forwarded SIGTERM until the service child exits.
    if (!linuxService || !stopRequested) source.removeListener("SIGTERM", stop);
  };
}
