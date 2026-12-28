import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { CodeToolchainRegistry } from "./codeToolchainRegistry";

it.runIf(existsSync("/usr/bin/python3"))(
  "uses the Python preset's own virtual environment and all three assigned listener ports",
  () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-debugpy-")));
    try {
      // No network or third-party packages. The fixture exercises the three
      // calling conventions of the debugpy 1.8.22 socket helper.
      execFileSync("/usr/bin/python3", ["-I", "-m", "venv", "--without-pip", root]);
      const bin = join(root, "bin");
      const python = join(bin, "python3");
      const site = execFileSync(
        python,
        ["-I", "-c", "import sysconfig; print(sysconfig.get_path('purelib'))"],
        { encoding: "utf8" },
      ).trim();
      expect(realpathSync(site).startsWith(root + "/")).toBe(true);
      const common = join(site, "debugpy", "common");
      mkdirSync(common, { recursive: true });
      writeFileSync(
        join(common, "sockets.py"),
        "def serve(name, handler, host, port=0, backlog=10): return [name, host, port, backlog]\n",
      );
      const script = join(bin, "debugpy-adapter");
      writeFileSync(
        script,
        `#!${python}
import json, sys
from debugpy.common import sockets
print(json.dumps([sys.argv,
    sockets.serve("Client", None, "localhost", 0),
    sockets.serve("Server", None, "localhost", port=0),
    sockets.serve("Launcher", None, "127.0.0.1", backlog=1)]))
`,
        { mode: 0o755 },
      );
      const registry = new CodeToolchainRegistry({
        platform: "darwin",
        settings: () => undefined,
        env: () => ({ PATH: bin }),
      });
      const [adapter] = registry.debugAdapterComponents();
      const command = adapter?.launchCommand?.(41000);
      if (command === undefined) throw new Error("Missing Python launch command");
      const output = execFileSync(command.executable, command.args, {
        cwd: root,
        env: { OCTANT_DEBUG_CHILD_PORT: "41001", OCTANT_DEBUG_CHILD_SERVER_PORT: "41002" },
        encoding: "utf8",
      });
      expect(JSON.parse(output)).toEqual([
        [script],
        ["Client", "localhost", 41001, 10],
        ["Server", "localhost", 41002, 10],
        ["Launcher", "127.0.0.1", 41000, 1],
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
