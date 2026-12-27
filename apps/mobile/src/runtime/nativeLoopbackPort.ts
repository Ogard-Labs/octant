import type {
  LoopbackListenerPort,
  LoopbackSocket,
} from "@octant/client-runtime/mobile-site-forwarder";
import { fromBase64, toBase64, type OctantPinnedTlsNativeModule } from "./pinnedTlsExchangePort";

let nextLoopback = 0;

/**
 * The site forwarder's port on the phone, over the native module, or undefined
 * when the module has none. Bytes cross as base64; an answer the module should
 * never give reads as a connection that is gone, or a port that did not open.
 */
export function nativeLoopbackPort(
  native: OctantPinnedTlsNativeModule,
): LoopbackListenerPort | undefined {
  const {
    loopbackOpen,
    loopbackAccept,
    loopbackRead,
    loopbackWrite,
    loopbackEnd,
    loopbackClose,
    loopbackStop,
  } = native;
  if (
    loopbackOpen === undefined ||
    loopbackAccept === undefined ||
    loopbackRead === undefined ||
    loopbackWrite === undefined ||
    loopbackEnd === undefined ||
    loopbackClose === undefined ||
    loopbackStop === undefined
  ) {
    return undefined;
  }
  return async () => {
    nextLoopback += 1;
    const id = `loopback-${nextLoopback}`;
    const port = await loopbackOpen(id);
    if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65_535) {
      loopbackStop(id);
      return undefined;
    }
    const socketOf = (connection: number): LoopbackSocket => ({
      read: async () => {
        const chunk = await loopbackRead(id, connection);
        return typeof chunk === "string" ? fromBase64(chunk) : undefined;
      },
      write: async (bytes) => (await loopbackWrite(id, connection, toBase64(bytes))) === true,
      end: () => loopbackEnd(id, connection),
      close: () => loopbackClose(id, connection),
    });
    return {
      port,
      accept: async () => {
        const connection = await loopbackAccept(id);
        return typeof connection === "number" ? socketOf(connection) : undefined;
      },
      stop: () => loopbackStop(id),
    };
  };
}
