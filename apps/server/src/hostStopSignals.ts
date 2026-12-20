import type { ServerLaunchConfig } from "./serverConfig";

export function installHostStopSignals(
  source: NodeJS.EventEmitter & { readonly platform: NodeJS.Platform },
  mode: ServerLaunchConfig["hostServiceMode"],
  stop: () => void,
): () => void {
  source.once("SIGINT", stop);
  // An upgrade can leave the previous systemd unit in place. It sends
  // SIGTERM to the host as well as the supervisor that forwards it.
  if (source.platform === "linux" && mode === "service") source.on("SIGTERM", stop);
  else source.once("SIGTERM", stop);
  return () => {
    source.removeListener("SIGINT", stop);
    source.removeListener("SIGTERM", stop);
  };
}
