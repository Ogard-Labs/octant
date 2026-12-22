import { decodeTriagePreview, type TriagePreview } from "@octant/contracts/support-bundle";
import {
  DIAGNOSTIC_SECTIONS,
  DIAGNOSTIC_PROBLEM,
  diagnosticBrief,
  diagnosticFacts,
  diagnosticSystem,
  diagnosticCrashes,
  type DiagnosticSection,
} from "@octant/domain";
import { homedir, tmpdir } from "node:os";
import { readHostCrashRecords, resolveHostRuntimePaths } from "@octant/host-runtime";
import { openLocalControlSession, type LocalControlSession } from "./localControl";

interface TriageCommand {
  readonly include: ReadonlyArray<DiagnosticSection>;
  readonly report: boolean;
}

export function resolveTriageCommand(
  positional: readonly string[],
  flags: Readonly<Record<string, string | boolean>>,
): TriageCommand | undefined {
  if (positional.length !== 1 || positional[0] !== "triage") return undefined;
  if (Object.keys(flags).some((name) => name !== "include" && name !== "report")) return undefined;
  if (flags.report !== undefined && flags.report !== true) return undefined;
  const raw = flags.include;
  if (raw !== undefined && typeof raw !== "string") return undefined;
  const requested = raw === undefined ? DIAGNOSTIC_SECTIONS : raw === "none" ? [] : raw.split(",");
  const include = DIAGNOSTIC_SECTIONS.filter((section) => requested.includes(section));
  if (include.length !== requested.length) return undefined;
  return { include, report: flags.report === true };
}

async function readTriage(
  session: LocalControlSession,
  dataDirectory: string | undefined,
  command: TriageCommand,
): Promise<TriagePreview> {
  if (session.kind === "opened") {
    try {
      const response = await session.send({
        method: "GET",
        path: "/api/diagnostics/bundle/preview?view=triage",
      });
      if (response.status === 200) return decodeTriagePreview(response.body);
    } catch {
      // An older host returns a bundle list. Never print that list or a raw refusal.
    } finally {
      await session.close();
    }
  }
  // Recovery uses these same bounded files. A missing or unreadable folder
  // looks empty to the reader, so do not claim there were zero crashes.
  const records =
    dataDirectory && command.include.includes("crashes")
      ? await readHostCrashRecords(dataDirectory)
      : [];
  return {
    ...diagnosticSystem(process.platform, process.arch),
    ...(records.length === 0 ? {} : { crashes: diagnosticCrashes(records) }),
  };
}

type Output = { readonly write: (chunk: string) => unknown };

export async function runLocalDiagnosticsTriage(
  command: TriageCommand,
  env: Readonly<Record<string, string | undefined>>,
  stdout: Output,
): Promise<number> {
  const host = {
    env,
    platform: process.platform,
    home: homedir(),
    temporaryDirectory: tmpdir(),
    uid: process.getuid?.() ?? 0,
    createDataDirectory: false,
  };
  let dataDirectory: string | undefined;
  let session: LocalControlSession = { kind: "refuses", reason: "Unavailable" };
  try {
    dataDirectory = resolveHostRuntimePaths(host, { createDataDirectory: false }).dataDirectory;
    const boundedFetch = (url: Parameters<typeof fetch>[0], init?: RequestInit) =>
      fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(5000) });
    session = await openLocalControlSession({
      host,
      fetch: Object.assign(boundedFetch, { preconnect: fetch.preconnect }),
    });
  } catch {
    // An unavailable data volume or broken owner receipt is a recovery case.
  }
  return runDiagnosticsTriage({ command, session, dataDirectory, stdout });
}

export async function runDiagnosticsTriage(input: {
  readonly command: TriageCommand;
  readonly session: LocalControlSession;
  readonly dataDirectory: string | undefined;
  readonly stdout: Output;
}): Promise<number> {
  const preview = await readTriage(input.session, input.dataDirectory, input.command);
  const brief = diagnosticBrief(
    DIAGNOSTIC_PROBLEM,
    diagnosticFacts(preview),
    input.command.include,
    input.command.report,
  );
  input.stdout.write(
    "Local draft only. Edit and review before sharing. Nothing was sent.\n\n" + brief + "\n",
  );
  return 0;
}
