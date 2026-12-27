/**
 * The stdio adapter chooses ephemeral ports even when given debugServer.
 * Keep all three listeners on the ports already granted by Seatbelt (DB6,
 * DB9). This hook is private to one Python process. No sitecustomize file
 * or PYTHONPATH is inherited by the program under test.
 */
const bootstrap = `
import os, runpy, sys
from debugpy.common import sockets

_, adapter, launcher = sys.argv
sys.argv[:] = [adapter]
ports = {
    "Launcher": int(launcher),
    "Client": int(os.environ["OCTANT_DEBUG_CHILD_PORT"]),
    "Server": int(os.environ["OCTANT_DEBUG_CHILD_SERVER_PORT"]),
}
serve = sockets.serve

def serve_on_assigned_port(name, handler, host, port=0, *args, **kwargs):
    return serve(name, handler, host, ports[name], *args, **kwargs)

sockets.serve = serve_on_assigned_port
runpy.run_path(adapter, run_name="__main__")
`;

/** Only standard Python console scripts, never a shell command or a PATH lookup. */
export function debugpyInterpreter(shebang: string): string | undefined {
  if (shebang.includes("\0")) return undefined;
  return /^#![ \t]*(\/\S*\/python(?:\d+(?:\.\d+)?)?)[ \t]*$/u.exec(shebang)?.[1];
}

export function macOSDebugpyCommand(python: string, adapter: string, debugPort: number) {
  // Preserve the interpreter symlink so Python finds the virtual environment.
  // Isolated mode keeps the checkout and PYTHONPATH out of the adapter imports.
  return {
    executable: python,
    args: ["-I", "-B", "-c", bootstrap, adapter, String(debugPort)],
  };
}
