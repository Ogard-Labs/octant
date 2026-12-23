import { existsSync } from "node:fs";
import { win32 } from "node:path";
import type { WindowsTerminalShell } from "@octant/contracts";
import { windowsSystemProgram } from "../process/windowsProcessTree";

/**
 * The shell an Octant terminal opens. zsh comes first because the terminal's
 * state handling is written for it and macOS always has it, but a stock
 * Ubuntu host has no `/bin/zsh`: Bubblewrap then failed every terminal with
 * "execvp /bin/zsh: No such file or directory". Such a host gets bash, or the
 * POSIX shell every Linux system carries.
 */
export function defaultTerminalShell(exists: (path: string) => boolean = existsSync): string {
  return TERMINAL_SHELL_CANDIDATES.find((shell) => exists(shell)) ?? "/bin/sh";
}

const TERMINAL_SHELL_CANDIDATES = ["/bin/zsh", "/bin/bash", "/bin/sh"] as const;

/**
 * The shell a terminal opens on this host. A Windows host opens the shell
 * Settings › Editor & terminal names (Windows PowerShell when nothing is chosen), never a
 * POSIX shell guessed from what might be installed; macOS and Linux keep the
 * login shell above.
 */
export function terminalShellFor(input: {
  readonly platform: NodeJS.Platform;
  readonly windowsShell: WindowsTerminalShell | undefined;
  readonly environment?: NodeJS.ProcessEnv;
}): string {
  if (input.platform !== "win32") return defaultTerminalShell();
  const environment = input.environment ?? process.env;
  switch (input.windowsShell ?? "powershell") {
    case "powershell":
      return windowsSystemProgram("WindowsPowerShell\\v1.0\\powershell.exe", environment);
    case "pwsh":
      return win32.join(
        environment.ProgramFiles ?? environment.PROGRAMFILES ?? "C:\\Program Files",
        "PowerShell",
        "7",
        "pwsh.exe",
      );
    case "cmd":
      return windowsSystemProgram("cmd.exe", environment);
  }
}

/**
 * The arguments a Windows shell opens with: interactive with no banner, or
 * running one command and exiting. A shell this does not know is refused
 * (undefined) rather than handed POSIX `-lc`, which none of them read.
 */
export function windowsShellArguments(
  shell: string,
  command: string | undefined,
): ReadonlyArray<string> | undefined {
  switch (win32.basename(shell).toLowerCase()) {
    case "powershell.exe":
    case "pwsh.exe":
      return command === undefined ? ["-NoLogo"] : ["-NoLogo", "-Command", command];
    case "cmd.exe":
      return command === undefined ? ["/D"] : ["/D", "/S", "/C", command];
    default:
      return undefined;
  }
}

/**
 * How an agent's command is typed so its shell reports that it finished and
 * with what exit code, and the pattern that reads that back.
 *
 * The completion is part of the same input the shell parses with the command,
 * never a second line typed ahead into the terminal, and the command sits on
 * a line of its own, so a trailing comment in it hides nothing after it (a
 * PowerShell `# note` hid the closing brace and the marker, so the command
 * never ran): a foreground program
 * that reads its input (a dev server, a test watcher) swallowed a typed-ahead
 * line, and a Ctrl-C flushed it, so the command never said it finished.
 *
 * Windows PowerShell has no POSIX `printf` and its `$?` is a Boolean, and
 * Command Prompt cannot print an escape character, so both print a plain-text
 * marker ending its line; PowerShell does too because a Windows 10 console
 * host may drop an OSC sequence. ConPTY can redraw the prompt with a cursor
 * move instead of a newline, so PowerShell uses a printable closing delimiter.
 * The pattern needs the marker's whole frame, so a read that stops inside `exit=127`
 * is not taken as exit code 1, and takes a signed code, as Windows reports.
 * The shell's echo of the typed input never matches: there the exit code is
 * still a variable, not digits.
 */
export function terminalCompletion(
  shell: string,
  marker: string,
): { readonly wrap: (command: string) => string; readonly pattern: RegExp } {
  const plain = new RegExp(
    `octant=${marker};exit=(-?\\d+)(?:\\u001b\\[[0-9;?]*[A-Za-z])*\\r?\\n`,
    "g",
  );
  switch (win32.basename(shell).toLowerCase()) {
    case "powershell.exe":
    case "pwsh.exe":
      return {
        wrap: (command) => powerShellCompletion(command, marker),
        pattern: new RegExp(`octant=${marker};exit=(-?\\d+);end`, "g"),
      };
    case "cmd.exe":
      // A successful built-in leaves ERRORLEVEL as it was, so `(call )` sets
      // it to 0 first; `%^ERRORLEVEL%` is expanded when `call` runs, after the
      // command, not when the line is read.
      return {
        wrap: (command) =>
          `(call ) & (\r${command}\r) & call echo octant=${marker};exit=%^ERRORLEVEL%`,
        pattern: plain,
      };
    default:
      return {
        wrap: (command) =>
          `{\r${command}\r}; printf '\\033]777;octant=${marker};exit=%s\\007' "$?"`,
        pattern: new RegExp(`\\u001b\\]777;octant=${marker};exit=(-?\\d+)\\u0007`, "g"),
      };
  }
}

function powerShellCompletion(command: string, marker: string): string {
  const script = [
    "$octantOk = $null; $octantLastError = $Error[0]; $octantLastExit = $global:LASTEXITCODE; $octantCommand = {",
    command,
    "$octantOk = $?",
    "}; . $octantCommand; $octantBlockOk = $?; $octantExit = & {",
    // The inner status covers the last statement, including recovery. A bare
    // return skips it, so a clean return uses the status of the dot invocation.
    "$octantNewError = $Error.Count -gt 0 -and -not [object]::ReferenceEquals($Error[0], $octantLastError)",
    "if ($octantOk -or ($null -eq $octantOk -and $octantBlockOk -and -not $octantNewError)) { return 0 }",
    // Native invocation replaces the boxed value even when the number repeats.
    // Reading it without assignment keeps the last exit visible to later input.
    "if ($null -eq $octantOk -or -not $LASTEXITCODE -or [object]::ReferenceEquals($global:LASTEXITCODE, $octantLastExit)) { return 1 }",
    "if (-not $octantNewError -or $Error[0].Exception.GetType().Name -eq 'NativeCommandExitException') { return $LASTEXITCODE }",
    // Older PowerShell and the default native error policy can leave an
    // earlier cmdlet's error as the newest record. Attribute a newer native
    // exit to the final pipeline only when the record comes from before it
    // and the pipeline names an application. Look up names without importing
    // modules or running any part of the submitted command again.
    "$octantFailure = $Error[0].InvocationInfo",
    "$octantPipeline = $octantCommand.Ast.EndBlock.Statements[-2]",
    "if ($octantPipeline -is [System.Management.Automation.Language.PipelineAst] -and $null -ne $octantFailure -and $octantFailure.ScriptLineNumber -gt 0 -and [string]$octantFailure.ScriptName -eq [string]$octantCommand.File) {",
    "  $octantStart = $octantPipeline.Extent",
    "  if ($octantFailure.ScriptLineNumber -lt $octantStart.StartLineNumber -or ($octantFailure.ScriptLineNumber -eq $octantStart.StartLineNumber -and $octantFailure.OffsetInLine -lt $octantStart.StartColumnNumber)) {",
    "    foreach ($octantElement in $octantPipeline.PipelineElements) {",
    "      if ($octantElement -isnot [System.Management.Automation.Language.CommandAst]) { continue }",
    "      $octantProgram = $octantElement.GetCommandName()",
    "      if (-not $octantProgram -and $octantElement.CommandElements[0] -is [System.Management.Automation.Language.VariableExpressionAst]) {",
    "        $octantProgram = $ExecutionContext.SessionState.PSVariable.GetValue($octantElement.CommandElements[0].VariablePath.UserPath)",
    "      }",
    "      if ($octantProgram -isnot [string] -or -not $octantProgram) { continue }",
    "      foreach ($octantResolved in $ExecutionContext.InvokeCommand.GetCommands($octantProgram, [System.Management.Automation.CommandTypes]::All, $false)) {",
    "        if ($octantResolved -is [System.Management.Automation.ApplicationInfo]) { return $LASTEXITCODE }",
    "        break",
    "      }",
    "    }",
    "  }",
    "}",
    "return 1",
    `}; $octantCommand = $null; [Console]::WriteLine("octant=${marker};exit=$octantExit;end")`,
  ].join("\r\n");
  // ConPTY and PSReadLine can leave a pasted block of physical lines at the
  // continuation prompt even after Enter. Submit one line and restore the
  // script's line breaks inside the shell, in the terminal's current scope.
  const encoded = Buffer.from(script, "utf8").toString("base64");
  return `. ([scriptblock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}'))))`;
}
