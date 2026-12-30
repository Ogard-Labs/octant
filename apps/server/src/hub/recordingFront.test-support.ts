// A front on loopback that carries every byte to a service and keeps a copy,
// so a relay test can look for what the service must never see readable.

import { createServer as createTcpServer, connect as connectTcp, type Server } from "node:net";

/** Extract and unmask RFC 6455 WebSocket frame payloads after the HTTP upgrade header. */
function decodeWebSocketPayloads(stream: Buffer): Buffer {
  const headerEnd = stream.indexOf("\r\n\r\n");
  if (headerEnd === -1) return Buffer.alloc(0);
  const payloads: Buffer[] = [];
  let offset = headerEnd + 4;
  while (offset + 2 <= stream.length) {
    const second = stream[offset + 1];
    if (second === undefined) break;
    const masked = (second & 0x80) !== 0;
    let length = second & 0x7f;
    offset += 2;
    if (length === 126) {
      if (offset + 2 > stream.length) break;
      length = stream.readUInt16BE(offset);
      offset += 2;
    } else if (length === 127) {
      if (offset + 8 > stream.length) break;
      length = Number(stream.readBigUInt64BE(offset));
      offset += 8;
    }
    let mask: Buffer | undefined;
    if (masked) {
      if (offset + 4 > stream.length) break;
      mask = stream.subarray(offset, offset + 4);
      offset += 4;
    }
    if (offset + length > stream.length) break;
    const payload = Buffer.from(stream.subarray(offset, offset + length));
    offset += length;
    if (mask !== undefined) {
      for (let i = 0; i < payload.length; i += 1) {
        payload[i] = (payload[i] ?? 0) ^ (mask[i & 3] ?? 0);
      }
    }
    payloads.push(payload);
  }
  return Buffer.concat(payloads);
}

/**
 * Everything between the device and the service passes here, as a front would carry it.
 * It asks where the service listens for each connection, since a restart can move it.
 */
export async function recordingFront(
  targetPort: () => number,
  cleanups: Array<() => Promise<void> | void>,
) {
  const seen: Buffer[] = [];
  const connections: Array<{
    readonly clientToServer: Buffer[];
    readonly serverToClient: Buffer[];
  }> = [];
  const server: Server = createTcpServer((inbound) => {
    const outbound = connectTcp({ host: "127.0.0.1", port: targetPort() });
    const record = { clientToServer: [] as Buffer[], serverToClient: [] as Buffer[] };
    connections.push(record);
    inbound.on("data", (chunk: Buffer) => {
      seen.push(chunk);
      record.clientToServer.push(chunk);
      outbound.write(chunk);
    });
    outbound.on("data", (chunk: Buffer) => {
      seen.push(chunk);
      record.serverToClient.push(chunk);
      inbound.write(chunk);
    });
    inbound.on("close", () => outbound.destroy());
    outbound.on("close", () => inbound.destroy());
    inbound.on("error", () => undefined);
    outbound.on("error", () => undefined);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("No front port.");
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return {
    port: address.port,
    seen: () => Buffer.concat(seen),
    decodedPayloads: () =>
      Buffer.concat(
        connections.flatMap((connection) => [
          decodeWebSocketPayloads(Buffer.concat(connection.clientToServer)),
          decodeWebSocketPayloads(Buffer.concat(connection.serverToClient)),
        ]),
      ),
  };
}
