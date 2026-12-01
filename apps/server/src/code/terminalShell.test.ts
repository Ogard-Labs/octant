import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  defaultTerminalShell,
  terminalCompletion,
  terminalShellFor,
  windowsShellArguments,
} from "./terminalShell";

describe("defaultTerminalShell", () => {
  it("keeps zsh where the host has it", () => {
    expect(defaultTerminalShell(() => true)).toBe("/bin/zsh");
  });

  it("opens bash on a Linux host that has no zsh", () => {
    expect(defaultTerminalShell((path) => path !== "/bin/zsh")).toBe("/bin/bash");
  });

  it("falls back to the POSIX shell when neither zsh nor bash is installed", () => {
    expect(defaultTerminalShell((path) => path === "/bin/sh")).toBe("/bin/sh");
  });
});

describe("the shell a Windows terminal opens", () => {
  const environment = { SystemRoot: "C:\\Windows", ProgramFiles: "C:\\Program Files" };

  it("opens Windows PowerShell when Settings names no shell, and the named shell otherwise", () => {
    expect(terminalShellFor({ platform: "win32", windowsShell: undefined, environment })).toBe(
      "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    );
    expect(terminalShellFor({ platform: "win32", windowsShell: "pwsh", environment })).toBe(
      "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
    );
    expect(terminalShellFor({ platform: "win32", windowsShell: "cmd", environment })).toBe(
      "C:\\Windows\\System32\\cmd.exe",
    );
  });

  it("keeps the login shell on macOS and Linux whatever the Windows setting says", () => {
    expect(terminalShellFor({ platform: "linux", windowsShell: "cmd" })).toMatch(/^\/bin\//);
  });

  it("opens each Windows shell with its own arguments and refuses one it does not know", () => {
    const powershell = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
    expect(windowsShellArguments(powershell, undefined)).toEqual(["-NoLogo"]);
    expect(windowsShellArguments(powershell, "npm test")).toEqual([
      "-NoLogo",
      "-Command",
      "npm test",
    ]);
    expect(windowsShellArguments("C:\\Windows\\System32\\cmd.exe", "dir")).toEqual([
      "/D",
      "/S",
      "/C",
      "dir",
    ]);
    expect(
      windowsShellArguments("C:\\Program Files\\Git\\bin\\bash.exe", undefined),
    ).toBeUndefined();
  });
});

describe("how a terminal command says it finished", () => {
  const marker = "oo0123456789abcdef";
  const powershell = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
  const pwsh = "C:\\Program Files\\PowerShell\\7\\pwsh.exe";
  const cmd = "C:\\Windows\\System32\\cmd.exe";
  const codes = (transcript: string, pattern: RegExp) =>
    [...transcript.matchAll(pattern)].map((match) => match[1]);
  // PSReadLine echoes the typed line token by token, coloured, after its prompt.
  const colouredEcho = (line: string) =>
    `PS C:\\work> ${line
      .split(" ")
      .map((token) => `\u001b[93m${token}\u001b[0m`)
      .join(" ")}\r\n`;

  it.each(["/bin/zsh", cmd])(
    "types %s's completion in the same input as the command, so a program reading its input cannot take it",
    (shell) => {
      const typed = terminalCompletion(shell, marker).wrap("npm run dev");
      // One input the shell parses before it runs anything: the command, then the completion.
      expect(typed.indexOf("npm run dev")).toBeGreaterThanOrEqual(0);
      expect(typed.indexOf("npm run dev")).toBeLessThan(typed.indexOf(`octant=${marker}`));
      // The input opens a block before the command, so the shell reads it all before running any.
      expect(typed.split("\r")[0]).toMatch(/[{(]$/);
    },
  );

  it("groups a POSIX command in braces ahead of printf and reads its framed code", () => {
    const { wrap, pattern } = terminalCompletion("/bin/zsh", marker);
    const typed = wrap("npm test &");
    // A newline before the closing brace keeps a command ending in & valid.
    expect(typed.startsWith("{\rnpm test &\r}; printf")).toBe(true);
    const echoed = `% {\r\ncursh> npm test &\r\ncursh> ${typed.split("\r")[2]}\r\n`;
    expect(codes(echoed, pattern)).toEqual([]);
    expect(codes(`${echoed}\u001b]777;octant=${marker};exit=0\u0007`, pattern)).toEqual(["0"]);
  });

  it.each([powershell, pwsh])(
    "runs %s's command in the current scope and leaves $LASTEXITCODE available",
    (shell) => {
      const { wrap, pattern } = terminalCompletion(shell, marker);
      const typed = wrap("cmd /c exit 7");
      const payload =
        /^\. \(\[scriptblock\]::Create\(\[Text.Encoding\]::UTF8\.GetString\(\[Convert\]::FromBase64String\('([A-Za-z0-9+/=]+)'\)\)\)\)$/u.exec(
          typed,
        )?.[1];
      expect(typed).not.toMatch(/[\r\n]/u);
      expect(payload).toBeDefined();
      const script = Buffer.from(payload ?? "", "base64").toString("utf8");
      expect(typed).not.toContain("printf");
      expect(script).toContain("{\r\ncmd /c exit 7\r\n$octantOk = $?\r\n}; . $octantCommand;");
      // A later command still reads what the last program left.
      expect(script).not.toMatch(/\$(global:)?LASTEXITCODE\s*=[^=]/);
      // Plain text ending its line: a Windows 10 console host may drop an OSC sequence.
      expect(script).toContain(`[Console]::WriteLine("octant=${marker};exit=$octantExit;end")`);
      const echoed = colouredEcho(typed);
      expect(codes(echoed, pattern)).toEqual([]);
      expect(
        codes(`${echoed}octant=${marker};exit=7;end\u001b[24;1HPS C:\\work> `, pattern),
      ).toEqual(["7"]);
      expect(codes(`${echoed}octant=${marker};exit=-1;end\r\n`, pattern)).toEqual(["-1"]);
    },
  );

  it("starts Command Prompt's line at ERRORLEVEL 0 and expands it after the command, with a signed code", () => {
    const { wrap, pattern } = terminalCompletion(cmd, marker);
    const typed = wrap("cd");
    // A successful built-in such as cd leaves ERRORLEVEL as it was, so it is set to 0 first.
    expect(typed).toBe(`(call ) & (\rcd\r) & call echo octant=${marker};exit=%^ERRORLEVEL%`);
    const echoed = `C:\\work>(call ) & (\r\nMore? cd\r\nMore? ) & call echo octant=${marker};exit=%^ERRORLEVEL%\r\n`;
    expect(codes(echoed, pattern)).toEqual([]);
    expect(codes(`${echoed}octant=${marker};exit=0\r\n\r\nC:\\work>`, pattern)).toEqual(["0"]);
    expect(codes(`${echoed}octant=${marker};exit=-1073741510\u001b[K\r\n`, pattern)).toEqual([
      "-1073741510",
    ]);
  });

  it.each([
    ["/bin/zsh", `\u001b]777;octant=${marker};exit=12`],
    [powershell, `octant=${marker};exit=12`],
    [cmd, `octant=${marker};exit=12`],
  ])("does not read %s's marker cut off mid-read as a finished command", (shell, partial) => {
    const { pattern } = terminalCompletion(shell, marker);
    expect(codes(partial, pattern)).toEqual([]);
  });

  it.each([
    ["/bin/zsh", "ls # list the folder"],
    [cmd, "cd & rem show the folder"],
  ])(
    "keeps %s's command on its own line, so a trailing comment hides nothing after it",
    (shell, command) => {
      const lines = terminalCompletion(shell, marker).wrap(command).split("\r");
      const at = lines.indexOf(command);
      // The command is a line of its own, with the closing and the completion after it.
      expect(at).toBeGreaterThan(-1);
      expect(lines.slice(at + 1).join("\r")).toContain(`octant=${marker}`);
    },
  );

  const cmdletFailure = "Get-Item variable:__octant_missing -ErrorAction Continue";
  const nativeFailure = "cmd.exe /d /c exit 37";
  // The probe captured these completion frames verbatim on Windows Server.
  it.each([
    [
      powershell,
      "shell=5.1.26100.33822\r\noctant=octant-shell-probe;exit=37;end\r\nlastNative=37\r\n",
      "37",
    ],
    [
      pwsh,
      "shell=7.6.10\r\noctant-return\r\noctant=octant-shell-probe;exit=0;end\r\nlastNative=\r\n",
      "0",
    ],
  ])("reads the recorded PowerShell completion frame from %s", (shell, transcript, expected) => {
    expect(codes(transcript, terminalCompletion(shell, "octant-shell-probe").pattern)).toEqual([
      expected,
    ]);
  });

  const windowsCases = [
    [
      "reports the final native code after an earlier cmdlet error",
      `${cmdletFailure}; ${nativeFailure}`,
      "37",
      "37",
    ],
    [
      "reports the native code when the final pipeline pipes its output",
      `${cmdletFailure}; ${nativeFailure} | Out-Null`,
      "37",
      "37",
    ],
    [
      "reports a native code when a variable names the program",
      `$name = 'cmd.exe'; ${cmdletFailure}; & $name /d /c exit 37`,
      "37",
      "37",
    ],
    [
      "reports the final cmdlet error after a native failure",
      `${nativeFailure}\r${cmdletFailure}`,
      "1",
      "37",
    ],
    [
      "reports a clean early return even with an earlier native code",
      `${nativeFailure}; Write-Output returned; return`,
      "0",
      "37",
    ],
    ["reports a failed cmdlet without a native exit", cmdletFailure, "1", ""],
    [
      "reports an unchanged numeric code from a new native invocation",
      nativeFailure,
      "37",
      "37",
      nativeFailure,
    ],
    [
      "reports a native code when PowerShell also records an error for it",
      nativeFailure,
      "37",
      "37",
      "$PSNativeCommandUseErrorActionPreference = $true",
    ],
    [
      "reports success when the command handles a native failure",
      `${nativeFailure}; if ($LASTEXITCODE -eq 37) { Write-Output recovered }`,
      "0",
      "37",
    ],
    ["completes a command with a trailing comment", "Get-Location # keep this comment", "0", ""],
    [
      "keeps the prior native code visible to a successful command",
      "if ($LASTEXITCODE -ne 37) { throw 'wrong prior exit' }; Write-Output seen",
      "0",
      "37",
      nativeFailure,
    ],
  ] as const;
  for (const kind of ["powershell", "pwsh"] as const) {
    const windowsShell = terminalShellFor({ platform: "win32", windowsShell: kind });
    describe.runIf(process.platform === "win32" && existsSync(windowsShell))(kind, () => {
      for (const [label, command, expected, nativeCode, seed] of windowsCases) {
        it(
          label,
          () => {
            const { wrap, pattern } = terminalCompletion(windowsShell, marker);
            const input = [seed, wrap(command), '[Console]::WriteLine("native=$LASTEXITCODE");']
              .filter(Boolean)
              .join("\r\n");
            const encoded = Buffer.from(input, "utf16le").toString("base64");
            const result = spawnSync(
              windowsShell,
              ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
              { encoding: "utf8", windowsHide: true, timeout: 8_000 },
            );
            expect(result.error).toBeUndefined();
            expect(codes(result.stdout, pattern), result.stderr).toEqual([expected]);
            expect(result.stdout.split(/\r?\n/u)).toContain(`native=${nativeCode}`);
          },
          10_000,
        );
      }
    });
  }
});
