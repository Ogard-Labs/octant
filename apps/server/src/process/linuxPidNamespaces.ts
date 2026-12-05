import { readdirSync, readFileSync } from "node:fs";

/**
 * The first process of a PID namespace a sandboxed launch owns. Its start time
 * tells it apart from a later process that reuses the PID.
 */
export interface OwnedPidNamespace {
  readonly pid: number;
  readonly startTime: string;
}

export type PidNamespacesEnd =
  | { readonly status: "ended" }
  | { readonly status: "outlived"; readonly pids: ReadonlyArray<number> };

interface ProcessStat {
  readonly state: string;
  readonly parent: number;
  readonly startTime: string;
}

function processStat(pid: number): ProcessStat | undefined {
  let text: string;
  try {
    text = readFileSync(`/proc/${pid}/stat`, "utf8");
  } catch {
    return undefined;
  }
  // Field 2 is the command name in parentheses and may itself hold spaces or
  // ")", so the fields are counted from the last ")": state is field 3, the
  // parent field 4, and the start time field 22.
  const fields = text.slice(text.lastIndexOf(")") + 2).split(" ");
  const [state, parent] = fields;
  const startTime = fields[19];
  if (state === undefined || parent === undefined || startTime === undefined) return undefined;
  return { state, parent: Number(parent), startTime };
}

function startsPidNamespace(pid: number): boolean {
  let text: string;
  try {
    text = readFileSync(`/proc/${pid}/status`, "utf8");
  } catch {
    return false;
  }
  // NSpid lists the process's PID in each namespace from ours inward; the
  // first process of a nested namespace is 1 in the innermost one.
  const ids = /^NSpid:\s*(.+)$/m.exec(text)?.[1]?.trim().split(/\s+/) ?? [];
  return ids.length > 1 && ids.at(-1) === "1";
}

function childrenOf(pid: number): ReadonlyArray<number> {
  // Most kernels list a thread's children directly. Bubblewrap is
  // single-threaded, so its main thread's list is all of them.
  try {
    return readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8")
      .split(/\s+/)
      .filter((entry) => /^\d+$/.test(entry))
      .map(Number);
  } catch {
    // A kernel built without that list (OrbStack's, for one) is scanned
    // instead: measured at 11-19 ms over 2,000 processes.
  }
  let entries: ReadonlyArray<string>;
  try {
    entries = readdirSync("/proc");
  } catch {
    return [];
  }
  return entries
    .filter((entry) => /^\d+$/.test(entry))
    .map(Number)
    .filter((candidate) => processStat(candidate)?.parent === pid);
}

/**
 * The PID namespaces whose first process is a direct child of `pid`, as
 * Bubblewrap's outer process has. Read before that process is killed: once it
 * is gone, its children belong to another parent. Without a readable /proc
 * this finds none, and the revoke waits only for the launched process.
 */
export function pidNamespacesStartedBy(pid: number): ReadonlyArray<OwnedPidNamespace> {
  const owned: OwnedPidNamespace[] = [];
  for (const candidate of childrenOf(pid)) {
    const stat = processStat(candidate);
    if (stat?.parent !== pid || !startsPidNamespace(candidate)) continue;
    owned.push({ pid: candidate, startTime: stat.startTime });
  }
  return owned;
}

function stillRunning(namespace: OwnedPidNamespace): boolean {
  const stat = processStat(namespace.pid);
  return (
    stat !== undefined &&
    stat.startTime === namespace.startTime &&
    stat.state !== "Z" &&
    stat.state !== "X"
  );
}

/**
 * Waits until each namespace has ended. The kernel kills every other process
 * in a namespace when its first process exits, and that process turns zombie
 * only after the rest have exited, so a zombie or a missing PID means nothing
 * in the namespace still runs. The outer process exits first, before its
 * child has died: on a loaded Linux runner a detached writer in the namespace
 * kept appending for several milliseconds after that exit.
 */
export async function pidNamespacesEnded(
  namespaces: ReadonlyArray<OwnedPidNamespace>,
  timeoutMs: number,
): Promise<PidNamespacesEnd> {
  const deadline = Date.now() + timeoutMs;
  let running = namespaces.filter(stillRunning);
  while (running.length > 0) {
    if (Date.now() >= deadline)
      return { status: "outlived", pids: running.map((namespace) => namespace.pid) };
    await new Promise((resolve) => setTimeout(resolve, 10));
    running = running.filter(stillRunning);
  }
  return { status: "ended" };
}
