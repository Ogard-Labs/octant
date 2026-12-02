import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import { createBenchmarkCheckShell } from "../benchmarks/benchmarkCheckCommand";
import { RepositoryTestProcessPort } from "../code/repositoryTestProcessPort";
import { withoutSandboxToolPolicy } from "../process/sandboxRuntimePolicy";
import { makeProcessConfinementLive } from "../process/seatbeltProfile";
import type { BenchmarkCommandOutcome } from "@octant/domain";
import type { ProjectHookCommand } from "./projectHookService";

export function createProjectHookRunner(options: {
  readonly root: string;
  readonly scriptDirectory: string;
  readonly receiptDirectory: string;
  readonly homeDirectory?: string;
}): ProjectHookCommand {
  const confinement = makeProcessConfinementLive(
    options.homeDirectory === undefined ? {} : { homeDirectory: options.homeDirectory },
  );
  return (scope, action) =>
    withoutSandboxToolPolicy(async (): Promise<BenchmarkCommandOutcome> => {
      // A Project binding is canonical. A replaced folder must not redirect a
      // standing hook to another part of the host.
      if (!scope.current() || (await realpath(scope.root)) !== scope.root)
        return { status: "unavailable", message: "The Project folder is no longer available." };
      await mkdir(options.root, { recursive: true, mode: 0o700 });
      const directory = await realpath(await mkdtemp(join(options.root, "check-")));
      try {
        const process = new RepositoryTestProcessPort({
          receiptDirectory: options.receiptDirectory,
          temporaryDirectory: directory,
          harnessShellScriptDirectory: options.scriptDirectory,
          networkEgress: "none",
          refuseNewSession: true,
          confinement: {
            prepare: (input) => confinement.prepare({ ...input, writeBoundRoot: false }),
          },
        });
        const shell = createBenchmarkCheckShell({
          process,
          scriptDirectory: options.scriptDirectory,
          directory,
        });
        const run = await shell.run({
          command: action.command,
          timeoutMs: action.timeoutSeconds * 1000,
          cwd: scope.root,
          beforeLaunch: scope.current,
          ...(scope.signal === undefined ? {} : { signal: scope.signal }),
        });
        if (run.status === "ran")
          return { status: "exited", exitCode: run.exitCode ?? -1, output: run.output };
        if (run.status === "timed-out") return { status: "timed-out", output: run.output };
        return {
          status: "unavailable",
          message:
            run.status === "cancelled"
              ? "The Project hook was cancelled."
              : "The offline sandbox could not start the Project hook.",
        };
      } finally {
        await rm(directory, { recursive: true, force: true }).catch(() => undefined);
      }
    });
}
