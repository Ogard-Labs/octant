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
  { name: "terminating cmdlet before capture", command: "Get-Item variable:__octant_missing -ErrorAction Stop", expected: 1 },
  { name: "suppressed final cmdlet error after earlier failures", command: "Get-Item variable:__octant_missing -ErrorAction Continue; cmd.exe /d /c exit 37; Write-Error ignored -ErrorAction Ignore", expected: 1 },
  { name: "dynamic native invocation", command: "$program = 'cmd.exe'; Get-Item variable:__octant_missing -ErrorAction Continue; & $program /d /c exit 37", expected: 37, candidateExploratory: true },
  { name: "native failure inside a pipeline", command: "Get-Item variable:__octant_missing -ErrorAction Continue; cmd.exe /d /c exit 37 | Out-Null", expected: 37, candidateExploratory: true },
] as const;

const candidate = (command: string, completion: string) => [
  "$octantOk = $null; $octantLastError = $Error[0]; $octantLastExit = $global:LASTEXITCODE; $octantCommand = {",
  command,
  "$octantOk = $?",
  "}; . $octantCommand; $octantBlockOk = $?; $octantExit = & {",
  "if ($octantOk -or ($null -eq $octantOk -and $octantBlockOk -and [object]::ReferenceEquals($Error[0], $octantLastError))) { return 0 }",
  "if ($null -eq $octantOk -or -not $LASTEXITCODE -or [object]::ReferenceEquals($global:LASTEXITCODE, $octantLastExit)) { return 1 }",
  "if ($Error.Count -eq 0 -or [object]::ReferenceEquals($Error[0], $octantLastError) -or $Error[0].Exception.GetType().Name -eq 'NativeCommandExitException') { return $LASTEXITCODE }",
  "$failure = $Error[0].InvocationInfo",
  "$tail = $octantCommand.Ast.EndBlock.Statements[-2]",
  '[Console]::WriteLine("statement=$($tail.GetType().Name): $tail; failure=$($failure.ScriptLineNumber):$($failure.OffsetInLine)")',
  "if ($tail -is [System.Management.Automation.Language.PipelineAst]) { $tail = $tail.PipelineElements[-1] }",
  '[Console]::WriteLine("tail=$($tail.GetType().Name): $tail; at=$($tail.Extent.StartLineNumber):$($tail.Extent.StartColumnNumber)")',
  "if ($tail -is [System.Management.Automation.Language.CommandAst] -and $null -ne $failure -and ($failure.ScriptLineNumber -lt $tail.Extent.StartLineNumber -or ($failure.ScriptLineNumber -eq $tail.Extent.StartLineNumber -and $failure.OffsetInLine -lt $tail.Extent.StartColumnNumber))) {",
  "  $name = $tail.GetCommandName()",
  "  if ($name) {",
  "    $commands = $ExecutionContext.InvokeCommand.GetCommands($name, [System.Management.Automation.CommandTypes]::All, $false).GetEnumerator()",
  "    $resolved = $commands.MoveNext()",
  '[Console]::WriteLine("name=$name found=$resolved type=$($commands.Current.CommandType)")',
  "    if ($resolved -and $commands.Current -is [System.Management.Automation.ApplicationInfo]) { return $LASTEXITCODE }",
  "  }",
  "}",
  "return 1",
  `}; [Console]::WriteLine("octant=${completion};exit=$octantExit")`,
].join("\r");

let unexpected = 0;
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
      "seed" in entry ? entry.seed : "",
      candidate(entry.command, marker + "-candidate"),
    ].join("\r\n");
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    const result = spawnSync(shell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], {
      encoding: "utf8", timeout: 10_000, windowsHide: true,
    });
    if (result.error) throw result.error;
    const completions = [...result.stdout.matchAll(pattern)].map((match) => Number(match[1]));
    const candidatePattern = terminalCompletion(shell, marker + "-candidate").pattern;
    const candidateCodes = [...result.stdout.matchAll(candidatePattern)].map((match) => Number(match[1]));
    if (!("candidateExploratory" in entry) && (candidateCodes.length !== 1 || candidateCodes[0] !== entry.expected)) unexpected++;
    console.log(JSON.stringify({
      kind, case: entry.name, expected: entry.expected, completions, candidateCodes, processExit: result.status,
      transcript: result.stdout.split(/\r?\n/u).filter(Boolean),
      errorOutput: candidateCodes[0] !== entry.expected ? result.stderr.slice(-2800) : undefined,
    }));
  }
}
if (unexpected > 0) process.exitCode = 1;
