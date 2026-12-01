import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { expect, it } from "vitest";
import { TerminalProcessPort } from "./terminalProcessPort";
import { terminalCompletion, terminalShellFor } from "./terminalShell";

const shell = terminalShellFor({ platform: "win32", windowsShell: "powershell" });
const nativeFailure = "Get-Item variable:__octant_missing -ErrorAction Continue; cmd.exe /d /c exit 37";
const experiment = [
  ["native-plain", false],
  ["old-group", false],
  ["wrapped-group", false],
  ["wrapped-group-split", true],
] as const;

it.runIf(process.platform === "win32")("compares completion on fresh interactive shells", async () => {
  for (const [kind, split] of experiment) {
    const directory = mkdtempSync(join(tmpdir(), "octant-native-pty-"));
    const terminal = new TerminalProcessPort({ receiptDirectory: join(directory, "receipts") }).start({
      shell, cwd: directory, stateScope: "fixture",
      environment: { SYSTEMROOT: process.env.SystemRoot ?? "C:\\Windows", PATH: process.env.PATH ?? "", USERPROFILE: process.env.USERPROFILE ?? directory },
      columns: 80, rows: 24, executionPolicy: "full-access", strict: false,
    });
    let transcript = "";
    terminal.onData((chunk) => { transcript += chunk; });
    try {
      await terminal.receiptReady;
      const startup = terminalCompletion(shell, "check-startup-" + kind);
      terminal.write('[Console]::WriteLine("octant=check-startup-' + kind + ';exit=$([int]5)")\r');
      await expect.poll(() => [...transcript.matchAll(startup.pattern)].length, { timeout: 8_000 }).toBe(1);
      const { wrap, pattern } = terminalCompletion(shell, "check-" + kind);
      const reporter = '[Console]::WriteLine("octant=check-' + kind + ';exit=$LASTEXITCODE")';
      const diagnostic = '; [Console]::WriteLine("signals: ok=$octantOk, native=$LASTEXITCODE, outer=$octantBlockOk"); $octantExit =';
      const input = kind === "native-plain" ? 'cmd.exe /d /c exit 37; ' + reporter
        : kind === "old-group" ? '$octantOk = $false; . {\r' + nativeFailure + '\r$octantOk = $?\r}; ' + reporter
        : wrap(nativeFailure).replace("; $octantExit =", diagnostic);
      const from = transcript.length;
      if (split) {
        terminal.write(input);
        await wait(500);
        terminal.write("\r");
      } else {
        terminal.write(input + "\r");
      }
      const found = await expect.poll(() => [...transcript.matchAll(pattern)].map((match) => match[1]), { timeout: 12_000 })
        .not.toHaveLength(0).then(() => true, () => false);
      const observed = transcript.slice(from);
      console.log(JSON.stringify({ kind, found, markers: [...observed.matchAll(pattern)].map((match) => match[1]),
        signals: observed.match(/signals: ok=(?:True|False), native=-?\d*, outer=(?:True|False)/u)?.[0],
        tail: found ? undefined : observed.slice(-700) }));
    } finally {
      await terminal.close();
      rmSync(directory, { recursive: true, force: true });
    }
  }
}, 100_000);
