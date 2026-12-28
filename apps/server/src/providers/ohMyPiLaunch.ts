import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { OH_MY_PI_MINIMUM_VERSION } from "@octant/contracts/providers";
import type { ProviderFailure } from "@octant/contracts";
import { versionAtLeast } from "./acpProcess";
import type { PiProcessPort } from "./piProcess";

export interface OhMyPiLaunch {
  readonly supportedVersion: string;
  readonly probe?: true;
  readonly model?: string;
}
type Launch = Parameters<PiProcessPort["start"]>[0];

function parts(version: string): [number, number, number] {
  const [major, minor, patch] = version.split(".");
  return [Number(major), Number(minor), Number(patch)];
}

export function checkOhMyPiVersion(
  version: string,
  configured: string,
): ProviderFailure | undefined {
  if (!/^\d+\.\d+\.\d+$/.test(configured)) {
    return {
      category: "invalid-configuration",
      message: "Oh My Pi requires a valid supported version.",
    };
  }
  // Profiles saved by discovery-only builds still carry the old 17.2.1 pin.
  const minimum = versionAtLeast(parts(configured), parts(OH_MY_PI_MINIMUM_VERSION))
    ? configured
    : OH_MY_PI_MINIMUM_VERSION;
  if (versionAtLeast(parts(version), parts(minimum))) return;
  return {
    category: "incompatible",
    message: `Oh My Pi ${version} cannot run turns. Install ${minimum} or later.`,
    diagnostic: {
      stage: "version-check",
      kind: "version-mismatch",
      detectedVersion: version,
      supportedVersion: minimum,
    },
  };
}

const reads = ["read", "grep", "glob"];
export function ohMyPiTools(input: Launch) {
  const nativeTools =
    input.mode === THREAD_ROUTE.text
      ? []
      : (input.executionPolicy === "plan" ? reads : [...reads, "edit", "write", "bash"]).filter(
          (name) => !input.blockedTools?.includes(name),
        );
  const hostTools = (input.tools ?? []).map((tool) => tool.name);
  const attestation =
    nativeTools.length === 0
      ? undefined
      : createHash("sha256")
          .update(JSON.stringify([nativeTools, hostTools]))
          .digest("hex")
          .slice(0, 32);
  return { nativeTools, hostTools, attestation };
}

/** Explicit trusted extension only. OMP invokes tool_call before sending tool_execution_start. */
export function ohMyPiLaunch(
  input: Launch,
  sessionDirectory: string,
  resumePath: string | undefined,
  readRootsCheck: string,
  skills?: string,
) {
  const { nativeTools, hostTools, attestation } = ohMyPiTools(input);
  const args = [
    "--mode",
    "rpc",
    "--no-extensions",
    "--no-skills",
    ...(skills && input.mode !== THREAD_ROUTE.text ? ["--skill", skills] : []),
    "--no-lsp",
    "--no-pty",
    "--no-title",
    "--no-prewalk",
    "--offline",
    // Otherwise OMP silently changes a Chat launched in its managed home to a temporary cwd.
    "--allow-home",
    ...(input.mode === THREAD_ROUTE.text
      ? []
      : (input.extraFolders ?? []).flatMap((folder) => ["--add-dir", folder])),
    ...(input.mode === THREAD_ROUTE.text ? ["--no-rules", "--no-context-files"] : []),
    "--session-dir",
    sessionDirectory,
    ...(input.ohMyPi?.probe
      ? ["--no-session"]
      : resumePath
        ? ["--session", resumePath]
        : ["--session-id", input.sessionId]),
    ...(input.ohMyPi?.model ? ["--model", input.ohMyPi.model] : []),
  ];
  if (attestation === undefined) return { args: [...args, "--no-tools"] };
  const path = join(input.piHome, `octant-omp-${attestation}.ts`);
  const source = `import * as nodeFs from "node:fs";
import * as nodePath from "node:path";
${readRootsCheck}
const reads = new Set(${JSON.stringify(reads)});
const native = new Set(${JSON.stringify(nativeTools)});
const host = new Set(${JSON.stringify(hostTools)});
export default function activate(pi) {
  pi.registerCommand("octant-tool-attestation", {
    description:"Octant managed tool catalog ${attestation}", handler:async()=>{}
  });
  pi.on("tool_call", async (event,ctx) => {
    if (host.has(event.toolName)) return;
    if (!native.has(event.toolName)) return {block:true,reason:"Tool unavailable in this thread"};
    if (reads.has(event.toolName)) {
      const paths = event.input?.path ?? event.input?.paths ?? ".";
      const inside = (path) => typeof path === "string" && !path.startsWith("~") &&
        !path.includes("://") && readsInsideRoots({input:{path}});
      if ((Array.isArray(paths) ? paths : [paths]).every(inside)) return;
    }
    if (process.env.OCTANT_PI_APPROVALS==="disabled") return;
    const allowed=await ctx.ui.confirm("Octant approval:"+event.toolCallId+":"+event.toolName,JSON.stringify(event.input));
    if(!allowed) return {block:true,reason:"Octant approval denied"};
  });
}
`;
  return {
    args: [
      ...args,
      "--trusted-extension",
      path,
      "--tools",
      nativeTools.join(","),
      "--only-mcp",
      "octant-none",
    ],
    extension: { path, source },
  };
}
