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
       src/checkout/checkoutThreadService.test.ts src/canvas/noProjectCanvas.integration.test.ts \\
       -t "private thread folders and repository selections|No project Markdown itinerary"`,
  ],
};

const canvas: Check = {
  name: "Artifact prototype containment",
  minutes: 8,
  command: ["bun", "run", "smoke:canvas-prototype-containment"],
};

export function macChecks(
  job: string,
  server: string,
  probeFiles: readonly string[] = [],
): readonly Check[] {
  if (server !== "true" && server !== "false") throw new Error("Missing macOS server scope");
  if (job === "client") return server === "true" ? [nightly, helper] : [nightly];
  if (job !== "confinement") throw new Error("Unknown macOS job");
  if (server === "false") return [canvas];

  // The escape suite checks the workflow's explicit list. An empty list
  // would inadvertently run every server test on this Mac.
  if (
    probeFiles.length === 0 ||
    probeFiles.some((file) => !/^src\/[\w./-]+\.test\.ts$/.test(file))
  ) {
    throw new Error("Expected macOS server probe paths");
  }
  return [
    canvas,
    {
      name: "macOS server, language-service and Seatbelt escape probes",
      minutes: 12,
      command: ["bun", "run", "--cwd", "apps/server", "test", "--", ...probeFiles],
    },
  ];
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
  const checks = macChecks(process.argv[2] ?? "", process.argv[3] ?? "", process.argv.slice(4));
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
