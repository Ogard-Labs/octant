// A device comes through Octant Connect to the same private listener as at
// home, so signing in turns that listener on when it is off: with the
// certificate this computer makes itself, on one of its own private addresses.

import {
  COMMAND_LINE_LISTENER_PORT,
  SETTINGS_LISTENER_PORT,
  remoteListenerOrigin,
  type PrivateListenerAddress,
} from "@octant/domain";
import type {
  PrivateListenerLifecycleController,
  SelfMadePrivateListenerConfig,
} from "../remote/privateListenerLifecycleController";
import type { PrivateListenerSettingPort } from "../remote/privateListenerSetting";
import type { ConnectListenerFacts } from "./connectIntroductions";

/** Two apps on one computer each need their own. */
const PORTS = [
  SETTINGS_LISTENER_PORT,
  COMMAND_LINE_LISTENER_PORT,
  SETTINGS_LISTENER_PORT + 1,
  SETTINGS_LISTENER_PORT + 2,
];

export function connectListener(options: {
  readonly controller: Pick<PrivateListenerLifecycleController, "status" | "enable" | "resume">;
  readonly setting: Pick<PrivateListenerSettingPort, "load" | "save">;
  readonly name: () => string;
  readonly addresses: () => ReadonlyArray<PrivateListenerAddress>;
}): {
  readonly ensureOn: () => Promise<void>;
  readonly facts: () => ConnectListenerFacts | undefined;
} {
  const { controller, setting } = options;
  const turnOn = async (config: SelfMadePrivateListenerConfig): Promise<boolean> => {
    try {
      await controller.enable(config);
    } catch {
      return false;
    }
    setting.save(config);
    return true;
  };
  return {
    // One that does not come on is no reason to refuse a sign-in: the status
    // says remote access is off, and Settings turns it on.
    ensureOn: async () => {
      if (controller.status().state === "ready") return;
      const saved = setting.load();
      if (saved !== undefined) {
        // What the person had before; another address would lock out what is paired.
        await controller.resume(saved).catch(() => undefined);
        return;
      }
      // A Tailscale address stays the same wherever the computer goes.
      const rank = ({ address, addressClass }: PrivateListenerAddress) =>
        (addressClass === "tailscale" ? 0 : 2) + (address.includes(":") ? 1 : 0);
      const [at] = [...options.addresses()].sort((left, right) => rank(left) - rank(right));
      if (at === undefined) return;
      const hostname = at.address;
      for (const port of PORTS) {
        const origin = remoteListenerOrigin(hostname, port);
        if (await turnOn({ hostname, port, origin, tls: "self-made" })) return;
      }
    },
    facts: () => {
      const { addresses, origin, state, tlsPin } = controller.status();
      if (state !== "ready" || origin === null) return undefined;
      const routes = (addresses ?? []).flatMap((each) =>
        each.primary || each.serving !== "served" || each.origin === null ? [] : [each.origin],
      );
      return {
        name: options.name(),
        origin,
        routes,
        ...(tlsPin === null ? {} : { pin: tlsPin }),
      };
    },
  };
}
