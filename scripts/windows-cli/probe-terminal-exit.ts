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
] as const;
for (const kind of ["powershell", "pwsh"] as const) {
  const shell = terminalShellFor({ platform: "win32", windowsShell: kind });
  for (const entry of cases) {
    const { wrap, pattern } = terminalCompletion(shell, marker);
    const wrapped = wrap(entry.command);
    const diagnostic = wrapped.replace(
      "; $octantExit =",
      '; $octantOuterOk = $?; $octantProbeError = $Error[0]; $octantProbeType = if ($null -ne $octantProbeError) { $octantProbeError.Exception.GetType().Name } else { "" }; [Console]::WriteLine("wrapped: outer=$octantOuterOk inner=$octantOk exit=$LASTEXITCODE error=$octantProbeType line=$($octantProbeError.InvocationInfo.ScriptLineNumber) col=$($octantProbeError.InvocationInfo.OffsetInLine) position=$($octantProbeError.InvocationInfo.Line)"); $octantExit =',
    );
    const script = [
      '[Console]::WriteLine("shell=$($PSVersionTable.PSVersion)");',
      "seed" in entry ? entry.seed : "",
      wrapped,
      '[Console]::WriteLine("lastNative=$LASTEXITCODE");',
      "seed" in entry ? entry.seed : "",
      diagnostic.replace(marker, marker + "-diagnostic"),
    ].join("\r\n");
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    const result = spawnSync(shell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], {
      encoding: "utf8", timeout: 10_000, windowsHide: true,
    });
    if (result.error) throw result.error;
    const completions = [...result.stdout.matchAll(pattern)].map((match) => Number(match[1]));
    console.log(JSON.stringify({
      kind, case: entry.name, expected: entry.expected, completions, processExit: result.status,
      transcript: result.stdout.split(/\r?\n/u).filter(Boolean),
      errorOutput: completions.length === 0 ? result.stderr.slice(0, 400) : undefined,
    }));
  }
}
