import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TerminalProcessPort } from "../../apps/server/src/code/terminalProcessPort";
import { terminalCompletion, terminalShellFor } from "../../apps/server/src/code/terminalShell";

const directory = mkdtempSync(join(tmpdir(), "octant-pty-probe-"));
const shell = terminalShellFor({ platform: "win32", windowsShell: "powershell" });
const terminal = new TerminalProcessPort({ receiptDirectory: join(directory, "receipts") }).start({
  shell, cwd: directory, stateScope: "octant-pty-probe",
  environment: { SYSTEMROOT: process.env.SystemRoot ?? "C:\\Windows", PATH: process.env.PATH ?? "", USERPROFILE: process.env.USERPROFILE ?? directory },
  columns: 80, rows: 24, executionPolicy: "full-access", strict: false,
});
let transcript = "";
terminal.onData((chunk) => { transcript += chunk; });
const waitForCode = async (marker: string, timeoutMs: number) => {
  const end = performance.now() + timeoutMs;
  const { pattern } = terminalCompletion(shell, marker);
  do {
    const observed = [...transcript.matchAll(pattern)].map((match) => match[1]);
    if (observed.length > 0) return observed;
    await Bun.sleep(100);
  } while (performance.now() < end);
  return [];
};
const command = "Get-Item variable:__octant_missing -ErrorAction Continue; cmd.exe /d /c exit 37";
const cases = ["plain", "baseline", "current", "consecutive-enter", "delayed-enter", "one-line", "tall"] as const;
try {
  await terminal.receiptReady;
  for (const name of cases) {
    const marker = "octant-pty-" + name;
    const wrap = terminalCompletion(shell, marker).wrap;
    let input = wrap(command);
    const start = transcript.length;
    if (name === "plain") input = '[Console]::WriteLine("octant=' + marker + ';exit=$([int]5)")';
    if (name === "baseline") input = '$octantOk = $false; . {\rWrite-Output baseline\r$octantOk = $?\r}; [Console]::WriteLine("octant=' + marker + ';exit=$([int](!$octantOk))")';
    if (name === "one-line") {
      const [opening, code, capture, closing] = input.split("\r");
      const quote = (line: string) => "'" + line.replaceAll("'", "''") + "'";
      input = opening.replace(/\{$/u, "[ScriptBlock]::Create(") + quote(code) + " + [char]10 + " + quote(capture) + "); " + closing.replace(/^\}; /u, "");
    }
    if (name === "tall") terminal.resize(120, 50);
    if (name === "consecutive-enter" || name === "delayed-enter") {
      terminal.write(input);
      if (name === "delayed-enter") await Bun.sleep(1_000);
      terminal.write("\r");
    } else {
      terminal.write(input + "\r");
    }
    const beforeEnter = await waitForCode(marker, 5_000);
    const tail = transcript.slice(start).slice(-480);
    let afterEnter: readonly string[] = [];
    if (beforeEnter.length === 0) {
      terminal.write("\r");
      afterEnter = await waitForCode(marker, 4_000);
    }
    console.log(JSON.stringify({ name, bytes: Buffer.byteLength(input), beforeEnter, afterEnter, tail: beforeEnter.length === 0 ? tail : undefined }));
    terminal.write("\x03");
    await Bun.sleep(450);
  }
} finally {
  await terminal.close();
  rmSync(directory, { force: true, recursive: true });
}
