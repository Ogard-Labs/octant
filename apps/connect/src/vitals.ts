import { readFileSync } from "node:fs";
import { statfs } from "node:fs/promises";
import { freemem, loadavg, totalmem } from "node:os";
import { connect as connectTls } from "node:tls";

const CERTIFICATE_CHECK_MS = 60 * 60 * 1000;
const CERTIFICATE_TIMEOUT_MS = 10_000;

export interface Vitals {
  /** The whole server's, which a container sees too. */
  readonly memory: { readonly used: number; readonly total: number };
  /** This service's own, and the most it may use. */
  readonly service: { readonly used: number; readonly most: number | undefined };
  readonly disk: { readonly used: number; readonly total: number } | undefined;
  /** How many processors' worth of work waits or runs, over the last five minutes. */
  readonly load: number;
  readonly processors: number;
}

/** What Linux could still hand out, which counts the memory its caches would give back. */
function memoryAvailable(): number {
  try {
    const found = /^MemAvailable:\s+(\d+) kB$/m.exec(readFileSync("/proc/meminfo", "utf8"));
    if (found?.[1] !== undefined) return Number(found[1]) * 1024;
  } catch {
    // Another system than Linux.
  }
  return freemem();
}

export async function readVitals(dataDir: string): Promise<Vitals> {
  const total = totalmem();
  const allowed = process.constrainedMemory();
  const disk = await statfs(dataDir).catch(() => undefined);
  return {
    memory: { used: total - memoryAvailable(), total },
    service: {
      used: process.memoryUsage.rss(),
      most: allowed > 0 && allowed < total ? allowed : undefined,
    },
    disk:
      disk === undefined
        ? undefined
        : { used: (disk.blocks - disk.bfree) * disk.bsize, total: disk.blocks * disk.bsize },
    load: loadavg()[1] ?? 0,
    processors: navigator.hardwareConcurrency,
  };
}

/** When the certificate a visitor is shown ends; undefined when it cannot be read or is not trusted. */
function certificateEnd(address: string): Promise<number | undefined> {
  const { hostname, port } = new URL(address);
  return new Promise((resolve) => {
    const socket = connectTls({
      host: hostname,
      port: port === "" ? 443 : Number(port),
      servername: hostname,
      timeout: CERTIFICATE_TIMEOUT_MS,
    });
    const done = (end?: number) => {
      socket.destroy();
      resolve(end);
    };
    socket.once("secureConnect", () => done(Date.parse(socket.getPeerCertificate().valid_to)));
    socket.once("timeout", () => done());
    socket.once("error", () => done());
  });
}

/** Looks at the service's own certificate once an hour, from when somebody first asks. */
export class CertificateWatch {
  readonly #address: string;
  #checkedAt = 0;
  #end: Promise<number | undefined> = Promise.resolve(undefined);

  constructor(address: string) {
    this.#address = address;
  }

  end(now: number): Promise<number | undefined> {
    if (!this.#address.startsWith("https:")) return Promise.resolve(undefined);
    if (now - this.#checkedAt >= CERTIFICATE_CHECK_MS) {
      this.#checkedAt = now;
      this.#end = certificateEnd(this.#address);
    }
    return this.#end;
  }
}
