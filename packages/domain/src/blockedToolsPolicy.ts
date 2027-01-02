import type { BlockableToolProvider } from "@octant/contracts/blocked-tools";
import { NATIVE_HARNESS_TOOL_NAMES, type NativeHarnessToolName } from "@octant/contracts";

/**
 * Codex's own tools its configuration can switch off for one thread: the
 * shell (`features.shell_tool` with `features.unified_exec`), the image view
 * (`features.view_image`) and web search (`web_search = "disabled"`). Codex
 * has no per-name switch for its other built-ins, so only these and its MCP
 * servers' tools are offered.
 */
export const CODEX_BLOCKABLE_TOOLS = ["shell", "view_image", "web_search"] as const;
export type CodexBlockableTool = (typeof CODEX_BLOCKABLE_TOOLS)[number];

/**
 * What blocking one of Octant Harness's tools takes away with it. Its
 * diagnostics and goal checks run a command, so a person who blocked commands
 * would otherwise still see one run.
 */
const HARNESS_TOOLS_THAT_RUN_COMMANDS = [
  "diagnostics",
  "goal-check",
] as const satisfies ReadonlyArray<NativeHarnessToolName>;

/** The built-in tools Octant Harness leaves out and refuses, from what the person blocked. */
export function withheldHarnessTools(
  blocked: ReadonlyArray<string>,
): ReadonlySet<NativeHarnessToolName> {
  const named = new Set(blocked);
  const withheld = new Set(NATIVE_HARNESS_TOOL_NAMES.filter((name) => named.has(name)));
  if (withheld.has("bash")) {
    for (const name of HARNESS_TOOLS_THAT_RUN_COMMANDS) withheld.add(name);
  }
  return withheld;
}

/** A tool of one of the provider's own MCP servers, as the person names it: `server__tool`. */
export function mcpServerTool(
  tool: string,
): { readonly server: string; readonly tool: string } | undefined {
  const separator = tool.indexOf("__");
  if (separator < 1) return undefined;
  const server = tool.slice(0, separator);
  const name = tool.slice(separator + 2);
  if (name.length === 0 || name.startsWith("_")) return undefined;
  return { server, tool: name };
}

/**
 * Why a provider cannot keep this tool blocked, or undefined when it can. A
 * block a provider could not enforce is refused when the person adds it, so
 * the list never names a tool that would still run.
 */
export function blockedToolRefusal(
  provider: BlockableToolProvider,
  tool: string,
): string | undefined {
  if (provider === "octant-harness") {
    return (NATIVE_HARNESS_TOOL_NAMES as ReadonlyArray<string>).includes(tool)
      ? undefined
      : `Octant Harness has no built-in tool named ${tool}. Its tools are ${NATIVE_HARNESS_TOOL_NAMES.join(", ")}.`;
  }
  if (provider !== "codex") return undefined;
  if ((CODEX_BLOCKABLE_TOOLS as ReadonlyArray<string>).includes(tool)) return undefined;
  if (mcpServerTool(tool) !== undefined) return undefined;
  return "Codex can block only shell, view_image, web_search and tools from MCP servers.";
}
