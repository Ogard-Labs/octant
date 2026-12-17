import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// Turbo passes the active marker to workspace scripts. Reacquiring the
// parent's lock here would block the very tasks it is waiting for.
const task = [process.execPath, ...process.argv.slice(2)];
const queue = join(homedir(), ".local", "bin", "devbox-verify");
const queued =
  process.platform === "linux" && !process.env.DEVBOX_VERIFY_ACTIVE && existsSync(queue);
const command = queued ? [queue, ...task] : task;

// Replace the launcher where possible so signals and exit status reach the
// caller directly. Windows has no execve.
if (process.platform !== "win32" && process.execve) {
  process.execve(queued ? queue : process.execPath, command, process.env);
}
const result = Bun.spawnSync(command, { stdin: "inherit", stdout: "inherit", stderr: "inherit" });
process.exit(result.exitCode);
