// Pair independent checks on the existing Macs. Keep Electron smokes
// serial with each other and compile the native helper before scripts tests.
interface Check {
  readonly name: string;
  readonly minutes: number;
  readonly command: readonly string[];
}

const nightly: Check = {
  name: "Nightly client smoke",
  minutes: 10,
  command: ["bun", "scripts/smoke-nightly-client.ts"],
};

const helper: Check = {
  name: "Thread file access with the native helper",
  minutes: 5,
  command: [
    "bash",
    "-ec",
    `export OCTANT_CODE_FILE_HELPER_PATH="$RUNNER_TEMP/octant-code-file-helper"
     bun scripts/build-code-file-helper.ts --destination "$OCTANT_CODE_FILE_HELPER_PATH"
     test -x "$OCTANT_CODE_FILE_HELPER_PATH"
     bun run --cwd apps/server test:unit -- \\
       src/code/codeService.test.ts src/canvas/noProjectCanvas.integration.test.ts \\
       -t "private thread folders and repository selections|No project Markdown itinerary"`,
  ],
};

const canvas: Check = {
  name: "Canvas prototype containment",
  minutes: 8,
  command: ["bun", "run", "smoke:canvas-prototype-containment"],
};

const probes: Check = {
  name: "macOS server, language-service and Seatbelt escape probes",
  minutes: 12,
  command: [
    "bun",
    "run",
    "--cwd",
    "apps/server",
    "test",
    "--",
    "src/automation/automationFileSources.test.ts",
    "src/canvas/artifactMirrorFilePort.test.ts",
    "src/persistence/threadArtifactPurge.test.ts",
    "src/code/codeDirectoryPort.test.ts",
    "src/work/workFilesystemPort.test.ts",
    "src/work/workConfinedWrite.test.ts",
    "src/work/workTurnService.test.ts",
    "src/code/codeLanguageServiceProcess.test.ts",
    "src/code/installedLanguageServersProcess.test.ts",
    "src/code/codeDebugServiceProcess.test.ts",
    "src/computerUse/desktopDaemonPort.test.ts",
    "src/process/seatbeltProfile.test.ts",
    "src/process/sessionEscapeProcess.test.ts",
    "src/process/secretGuard.test.ts",
    "src/secretStores/confinedCommandCredentialProcess.test.ts",
  ],
};

export function macChecks(job: string, server: string): readonly Check[] {
  if (server !== "true" && server !== "false") throw new Error("Missing macOS server scope");
  if (job === "client") return server === "true" ? [nightly, helper] : [nightly];
  if (job === "confinement") return server === "true" ? [canvas, probes] : [canvas];
  throw new Error("Unknown macOS job");
}

export async function runChecks(checks: readonly Check[], run: (check: Check) => Promise<number>) {
  const results = await Promise.allSettled(
    checks.map(async (check) => {
      const status = await run(check);
      if (status !== 0) throw new Error(`${check.name} exited with status ${status}`);
    }),
  );
  const errors = results.filter((result) => result.status === "rejected");
  if (errors.length)
    throw new AggregateError(
      errors.map((result) => result.reason),
      "macOS checks failed",
    );
}

if (import.meta.main) {
  const checks = macChecks(process.argv[2] ?? "", process.argv[3] ?? "");
  await runChecks(checks, async ({ name, minutes, command }) => {
    console.log(`Starting ${name}`);
    const child = Bun.spawn([...command], {
      stdout: "inherit",
      stderr: "inherit",
      timeout: minutes * 60_000,
      killSignal: "SIGKILL",
    });
    const status = await child.exited;
    console.log(`${name} exited with status ${status}`);
    return status;
  });
}
