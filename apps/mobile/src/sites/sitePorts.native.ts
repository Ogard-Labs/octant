import { requireOptionalNativeModule } from "expo";
import { createExchangeListenerUpgrade } from "@octant/client-runtime";
import { mobilePinnedListenerTransport } from "../runtime/mobilePinnedListenerTransport";
import { nativeLoopbackPort } from "../runtime/nativeLoopbackPort";
import {
  nativePinnedTlsExchangePort,
  type OctantPinnedTlsNativeModule,
} from "../runtime/pinnedTlsExchangePort";
import type { SitePorts } from "./openSite";

const native = requireOptionalNativeModule<OctantPinnedTlsNativeModule>("OctantPinnedTls");
const listen = native === null ? undefined : nativeLoopbackPort(native);

/** The phone's ways to a site; undefined in a build whose module has no port of its own. */
export const sitePorts: SitePorts | undefined =
  native === null || listen === undefined || native.write === undefined
    ? undefined
    : {
        pinnedTransport: mobilePinnedListenerTransport,
        listen,
        upgrade: ({ origin, trust }) =>
          createExchangeListenerUpgrade({
            origin,
            trust,
            port: nativePinnedTlsExchangePort(native),
          }),
        forgetPages: () => native.forgetWebPages?.(),
      };
