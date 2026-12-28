import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createHash } from "node:crypto";
import type { ExtensionSource } from "@octant/contracts/extensions";
import {
  AGENT_PLUGINS_MCP_SCHEMA,
  AgentPluginsError,
  loadUserAddedMcpPackage,
  type LoadedUserAddedMcpPackage,
} from "@octant/plugin-host/agent-plugins";
import {
  calculateExtensionPackageDigest,
  type ExtensionArchiveEntry,
  type ResolvedExtensionPackage,
} from "./packageInspector";

const semverPattern =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const slugPattern = /^[a-z][a-z0-9-]{0,63}$/;

export interface AgentPluginPackageInput {
  readonly source: ExtensionSource;
  readonly format: ResolvedExtensionPackage["format"];
  readonly archiveBytes: number;
  readonly entries: ReadonlyArray<ExtensionArchiveEntry>;
  readonly expectedDigest?: ResolvedExtensionPackage["expectedDigest"];
  readonly appVersion: string;
  readonly platform: NodeJS.Platform;
}

export class AgentPluginIngestionError extends Error {
  override readonly name = "AgentPluginIngestionError";

  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Normalize an MCP server written by UserAddedMcpServerStore for the lifecycle service. */
export function normalizeAgentPluginPackage(
  input: AgentPluginPackageInput,
): ResolvedExtensionPackage {
  if (input.source.kind !== "user-added") {
    throw new AgentPluginIngestionError(
      "unsupported-source",
      "Only user-added MCP servers are supported.",
    );
  }
  let loaded: LoadedUserAddedMcpPackage;
  try {
    loaded = loadUserAddedMcpPackage(input.entries);
  } catch (error) {
    if (error instanceof AgentPluginsError) {
      throw new AgentPluginIngestionError(error.code, error.message);
    }
    throw error;
  }

  const name = loaded.manifest.name;
  const slug = toOctantSlug(name);
  const version = toOctantVersion(loaded.manifest.version);
  const components: Array<Record<string, unknown>> = [];
  const packageCapabilities = new Set<string>();
  const entries = [...input.entries];
  const diagnostics: Array<{ code: string; message: string }> = loaded.diagnostics.map(
    (diagnostic) => ({
      code: diagnostic.code.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 128) || "plugin-invalid",
      message:
        diagnostic.message
          .replaceAll(String.fromCharCode(0), " ")
          .replace(/[\\/]+/g, " ")
          .trim()
          .slice(0, 1024) || "MCP server was skipped.",
    }),
  );
  const servers = loaded.servers.filter((server) => {
    if (server.type !== "stdio" || !server.command.startsWith("./")) return true;
    const entryPoint = server.command.slice(2);
    const present = entries.some((entry) => entry.kind === "file" && entry.path === entryPoint);
    if (!present) {
      diagnostics.push({
        code: "mcp-entry-point-missing",
        message: `MCP server ${server.name} was skipped because its command is missing.`,
      });
    }
    return present;
  });

  if (servers.length > 0) {
    // Persist a normalized mcp.json snapshot so configuration references stay
    // stable even when the package also carries diagnostics about skipped entries.
    const mcpPath = "mcp.json";
    const mcpDocument = {
      $schema: AGENT_PLUGINS_MCP_SCHEMA,
      mcpServers: Object.fromEntries(
        servers.map((server) => {
          if (server.type === "stdio") {
            return [
              server.name,
              {
                type: "stdio",
                command: server.command,
                ...(server.args === undefined ? {} : { args: server.args }),
                ...(server.env === undefined ? {} : { env: server.env }),
                ...(server.cwd === undefined ? {} : { cwd: server.cwd }),
              },
            ];
          }
          return [
            server.name,
            {
              type: server.type,
              url: server.url,
              ...(server.headers === undefined ? {} : { headers: server.headers }),
            },
          ];
        }),
      ),
    };
    const encoded = new TextEncoder().encode(stableJson(mcpDocument));
    const existing = entries.findIndex((entry) => entry.path === mcpPath);
    if (existing >= 0) {
      entries[existing] = { path: mcpPath, kind: "file", content: encoded };
    } else {
      entries.push({ path: mcpPath, kind: "file", content: encoded });
    }

    for (const server of servers) {
      const capabilities = ["mcp"];
      let entryPoint: string | undefined;
      if (server.type === "stdio") {
        if (server.command.startsWith("./")) {
          entryPoint = server.command.slice(2);
          const commandIndex = entries.findIndex(
            (entry) => entry.kind === "file" && entry.path === entryPoint,
          );
          if (commandIndex < 0) continue;
          entries[commandIndex] = { ...entries[commandIndex]!, executable: true };
        }
      } else {
        capabilities.push("network");
      }
      components.push({
        id: mcpComponentId(server.name),
        kind: "mcp-server",
        displayName: server.name,
        declaredCapabilities: [...new Set(capabilities)],
        configurationReference: mcpPath,
        ...(entryPoint === undefined ? {} : { entryPoint }),
      });
      for (const capability of capabilities) packageCapabilities.add(capability);
    }
  }

  if (components.length === 0) {
    throw new AgentPluginIngestionError("component-missing", "No supported MCP server was found.");
  }

  const sourceRef = input.source.sourceRef;
  const license =
    loaded.manifest.license === undefined
      ? { kind: "unreported" as const }
      : spdxOrCustom(loaded.manifest.license);
  const [onlyComponent] = components;
  const normalizedManifest = {
    manifestVersion: 1,
    extensionId: stableUuid(`extension:${sourceRef}:${name}`),
    packageId: stableUuid(`package:${sourceRef}:${name}`),
    slug,
    displayName: name,
    ...(loaded.manifest.description === undefined
      ? {}
      : { description: loaded.manifest.description.slice(0, 4096) }),
    version,
    digest: "sha256:" + "0".repeat(64),
    source: { kind: "plugin-package", sourceRef },
    provenance: {
      publisher: "local",
      sourceCommit: createHash("sha256").update(`agent-plugins:${name}`).digest("hex").slice(0, 16),
      reviewed: false,
    },
    license,
    compatibility: {
      platforms: compatibilityPlatforms(input.platform),
      modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
      providerFamilies: [],
    },
    declaredCapabilities: [...packageCapabilities].sort(),
    ...(components.length === 1 && onlyComponent !== undefined
      ? { primaryComponentId: onlyComponent.id }
      : {}),
    components: components.sort((left, right) => String(left.id).localeCompare(String(right.id))),
  };

  const digest = calculateExtensionPackageDigest(normalizedManifest, entries);
  const finalManifest = { ...normalizedManifest, digest };
  return {
    format: input.format,
    archiveBytes: input.archiveBytes,
    manifest: finalManifest,
    entries,
    ...(input.expectedDigest === undefined
      ? { expectedDigest: digest }
      : { expectedDigest: input.expectedDigest }),
    appVersion: input.appVersion,
    platform: input.platform,
    diagnostics,
  };
}

function toOctantSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/\./g, "-")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return slugPattern.test(slug)
    ? slug
    : `plugin-${createHash("sha256").update(name).digest("hex").slice(0, 16)}`;
}

function mcpComponentId(name: string): string {
  const token = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  if (name === token && slugPattern.test(token) && `mcp-${token}`.length <= 64) {
    return `mcp-${token}`;
  }
  const readable = token.slice(0, 40).replace(/-+$/g, "") || "server";
  const suffix = createHash("sha256").update(name).digest("hex").slice(0, 12);
  return `mcp-${readable}-${suffix}`;
}

function toOctantVersion(version: string | undefined): string {
  if (version !== undefined && semverPattern.test(version) && version.length <= 64) {
    return version;
  }
  return "0.0.0";
}

function compatibilityPlatforms(platform: NodeJS.Platform): Array<"macos" | "linux" | "windows"> {
  if (platform === "darwin") return ["macos", "linux", "windows"];
  if (platform === "win32") return ["windows", "macos", "linux"];
  return ["linux", "macos", "windows"];
}

function spdxOrCustom(value: string) {
  return /^[A-Za-z0-9-.+]{1,128}$/.test(value)
    ? { kind: "spdx" as const, identifier: value }
    : { kind: "custom" as const, label: value.slice(0, 256) };
}

function stableUuid(seed: string): string {
  const bytes = createHash("sha256")
    .update(`octant.agent-plugins\0${seed}`)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  return `{${Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`)
    .join(",")}}`;
}
