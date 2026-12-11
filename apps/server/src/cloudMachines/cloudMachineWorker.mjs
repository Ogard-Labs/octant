import { pathToFileURL } from "node:url";

// The OS profile denies native sockets, children, and host data. Every
// provider call travels over stdio to the host's CloudMachineHttpsPort, which
// enforces declared hosts and attaches the credential handle on the host side.
const write = process.stdout.write.bind(process.stdout);
const send = (value) => write(`${JSON.stringify(value)}\n`);
console.log = console.info = console.warn = console.error = () => {};

globalThis.fetch = async () => {
  throw new Error("Network is unavailable.");
};

let active = false;
let requestId = 0;
const waiting = new Map();

const https = {
  request: async (request) => {
    if (!active || requestId >= 64) {
      return { status: "refused", reason: "request-invalid" };
    }
    if (request?.signal?.aborted === true) {
      return { status: "cancelled" };
    }
    const id = ++requestId;
    const bodyBase64 =
      request.body === undefined
        ? undefined
        : Buffer.from(
            typeof request.body === "string" ? request.body : new Uint8Array(request.body),
          ).toString("base64");
    const response = new Promise((resolve) => waiting.set(id, resolve));
    const onAbort = () => {
      if (!waiting.has(id)) return;
      waiting.delete(id);
      send({ kind: "https-cancel", id });
      resolveCancelled();
    };
    let resolveCancelled = () => {};
    const cancelled = new Promise((resolve) => {
      resolveCancelled = () => resolve({ status: "cancelled" });
    });
    request.signal?.addEventListener("abort", onAbort, { once: true });
    send({
      kind: "https-request",
      id,
      method: request.method,
      url: request.url,
      ...(request.headers === undefined ? {} : { headers: request.headers }),
      ...(bodyBase64 === undefined ? {} : { bodyBase64 }),
      ...(request.credential === undefined ? {} : { credential: request.credential }),
      maxResponseBytes: request.maxResponseBytes,
    });
    try {
      return await Promise.race([response, cancelled]);
    } finally {
      request.signal?.removeEventListener("abort", onAbort);
    }
  },
};

let buffer = "";
let started = false;
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  if (Buffer.byteLength(buffer) > 16_777_216) process.exit(1);
  let newline;
  while ((newline = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      process.exit(1);
    }
    if (message.kind === "https-response") {
      const pending = waiting.get(message.id);
      waiting.delete(message.id);
      if (pending === undefined) continue;
      const result = message.result;
      if (result?.status === "answered") {
        pending({
          status: "answered",
          httpStatus: result.httpStatus,
          headers: result.headers,
          body: new Uint8Array(Buffer.from(result.bodyBase64, "base64")),
        });
      } else {
        pending(result ?? { status: "failed", reason: "unreachable" });
      }
    } else if (
      !started &&
      message.protocol === "cloud-machine-worker/1" &&
      ["create", "describe", "suspend", "resume", "destroy"].includes(message.act)
    ) {
      started = true;
      // Module initialization stays offline; the host-mediated HTTPS port only
      // opens once the stored entry module has been imported.
      import(pathToFileURL(process.argv[2]).href)
        .then(async (module) => {
          const target =
            typeof module.createCloudMachineTarget === "function"
              ? module.createCloudMachineTarget({ https })
              : module.cloudMachineTarget;
          if (
            target === undefined ||
            target === null ||
            typeof target[message.act] !== "function"
          ) {
            send({ kind: "failed" });
            return;
          }
          active = true;
          if (message.act === "create") {
            const result = await target.create({
              name: message.name,
              recipe: message.recipe,
              credential: message.credential,
              ...(message.sshPublicKey === undefined ? {} : { sshPublicKey: message.sshPublicKey }),
            });
            send({ kind: "create-result", result });
          } else {
            const result = await target[message.act]({
              providerMachineId: message.providerMachineId,
              credential: message.credential,
              ...(message.sshPublicKey === undefined ? {} : { sshPublicKey: message.sshPublicKey }),
            });
            send({ kind: "act-result", result });
          }
        })
        .catch(() => send({ kind: "failed" }));
    } else {
      process.exit(1);
    }
  }
});
process.stdin.on("end", () => process.exit(0));
