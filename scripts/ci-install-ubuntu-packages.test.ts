import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { expect, it } from "vitest";

const script = join(import.meta.dirname, "ci-install-ubuntu-packages.sh");
const install = "apt-get install -y --no-install-recommends bubblewrap socat";
const refresh = "apt-get update --error-on=any -o Acquire::Languages=none";

// Exercise the actual shell script on Linux and macOS. Only the stub and
// Bash builtins are available, so no test can invoke the host package manager.
function run(...statuses: number[]) {
  const result = spawnSync(
    "bash",
    [
      "-c",
      `
        PATH=/nonexistent
        statuses=("$@")
        index=0
        sudo() {
          echo "$@"
          local status=\${statuses[index]}
          index=$((index + 1))
          return "$status"
        }
        source "$0" bubblewrap socat
      `,
      script,
      ...statuses.map(String),
    ],
    { encoding: "utf8" },
  );
  return { status: result.status, calls: result.stdout.trim().split("\n") };
}

it("uses the runner's package indexes when the install succeeds", () => {
  expect(run(0)).toEqual({ status: 0, calls: [install] });
});

it("refreshes stale indexes once and installs the same packages", () => {
  expect(run(100, 0, 0)).toEqual({ status: 0, calls: [install, refresh, install] });
});

it("stops when the index refresh fails", () => {
  expect(run(100, 42)).toEqual({ status: 42, calls: [install, refresh] });
});

it("propagates a failed retry without refreshing again", () => {
  expect(run(100, 0, 43)).toEqual({ status: 43, calls: [install, refresh, install] });
});
