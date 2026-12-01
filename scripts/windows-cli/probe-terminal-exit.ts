import { spawnSync } from "node:child_process";
import { terminalCompletion, terminalShellFor } from "../../apps/server/src/code/terminalShell";

if (process.platform !== "win32") throw new Error("This probe needs native Windows.");
const marker = "octant-shell-probe";
const cases = [
  { name: "earlier cmdlet failure, then native exit", command: "Get-Item variable:__octant_missing -ErrorAction Continue; cmd.exe /d /c exit 37", expected: 37 },
  { name: "clean early return", command: "Write-Output octant-return; return", expected: 0 },
  { name: "failed cmdlet", command: "Get-Item variable:__octant_missing -ErrorAction Continue", expected: 1 },
  { name: "native exit", command: "cmd.exe /d /c exit 37", expected: 37 },
  { name: "native exit then failed cmdlet", command: "cmd.exe /d /c exit 37; Get-Item variable:__octant_missing -ErrorAction Continue", expected: 1 },
  { name: "native recovery", command: "cmd.exe /d /c exit 37; if ($LASTEXITCODE -eq 37) { Write-Output recovered }", expected: 0 },
  { name: "trailing comment", command: "Get-Location # kept on its own line", expected: 0 },
  { name: "previous native exit is visible", seed: "cmd.exe /d /c exit 51", command: "if ($LASTEXITCODE -ne 51) { throw 'wrong previous code' }; Get-Location", expected: 0 },
  { name: "a repeated native code is current", seed: "cmd.exe /d /c exit 37", command: "cmd.exe /d /c exit 37", expected: 37 },
  { name: "early return with an existing native code", seed: "cmd.exe /d /c exit 51", command: "return", expected: 0 },
  { name: "PowerShell native exit policy", seed: "$PSNativeCommandUseErrorActionPreference = $true", command: "Get-Item variable:__octant_missing -ErrorAction Continue; cmd.exe /d /c exit 37", expected: 37 },
  { name: "error on an earlier line", command: "Get-Item variable:__octant_missing -ErrorAction Continue\rcmd /d /c exit 37", expected: 37 },
  { name: "failed cmdlet on the next line", command: "cmd /d /c exit 37\rGet-Item variable:__octant_missing -ErrorAction Continue", expected: 1 },
  { name: "new native code before a bare return", command: "cmd.exe /d /c exit 37; return", expected: 0 },
  { name: "terminating cmdlet before capture", command: "Get-Item variable:__octant_missing -ErrorAction Stop", expected: 1, observational: true },
  { name: "suppressed final cmdlet error after earlier failures", command: "Get-Item variable:__octant_missing -ErrorAction Continue; cmd.exe /d /c exit 37; Write-Error ignored -ErrorAction Ignore", expected: 1 },
  { name: "dynamic native invocation", command: "$program = 'cmd.exe'; Get-Item variable:__octant_missing -ErrorAction Continue; & $program /d /c exit 37", expected: 37 },
  { name: "native failure inside a pipeline", command: "Get-Item variable:__octant_missing -ErrorAction Continue; cmd.exe /d /c exit 37 | Out-Null", expected: 37 },
] as const;


let unexpected = 0;
for (const kind of ["powershell", "pwsh"] as const) {
  const shell = terminalShellFor({ platform: "win32", windowsShell: kind });
  for (const entry of cases) {
    const { wrap, pattern } = terminalCompletion(shell, marker);
    const script = [
      '[Console]::WriteLine("shell=$($PSVersionTable.PSVersion)");',
      "seed" in entry ? entry.seed : "",
      wrap(entry.command),
      '[Console]::WriteLine("lastNative=$LASTEXITCODE");',
    ].join("\r\n");
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    const result = spawnSync(shell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], {
      encoding: "utf8", timeout: 10_000, windowsHide: true,
    });
    if (result.error) throw result.error;
    const completions = [...result.stdout.matchAll(pattern)].map((match) => Number(match[1]));
    if (!("observational" in entry) && (completions.length !== 1 || completions[0] !== entry.expected)) unexpected++;
    console.log(JSON.stringify({
      kind, case: entry.name, expected: entry.expected, completions, processExit: result.status,
      transcript: result.stdout, errorOutput: completions[0] !== entry.expected ? result.stderr.slice(-1800) : undefined,
    }));
  }
}
if (unexpected > 0) process.exitCode = 1;
