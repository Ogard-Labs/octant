import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { join } from "node:path";
import { decodeProviderModelId, type ProviderModel } from "@octant/contracts/providers";
import { parseRoutingConfig } from "./openCodeProcess";

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
}

/** A picker read never starts a server, executes plugins or interpolates files and environment values. */
export async function openCodeProjectModels(root: string): Promise<ReadonlyArray<ProviderModel>> {
  const models = new Map<string, ProviderModel>();
  for (const relative of [
    "opencode.json",
    "opencode.jsonc",
    ".opencode/opencode.json",
    ".opencode/opencode.jsonc",
  ]) {
    try {
      const path = join(root, relative);
      if ((await realpath(path)) !== path) continue;
      const file = await open(
        path,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      let config: Record<string, unknown>;
      try {
        const stat = await file.stat();
        if (
          !stat.isFile() ||
          stat.nlink !== 1 ||
          stat.size > 2 * 1024 * 1024 ||
          (await realpath(path)) !== path
        )
          continue;
        const data = Buffer.alloc(stat.size);
        const result = await file.read(data, 0, stat.size, 0);
        if (result.bytesRead !== stat.size) continue;
        config = object(parseRoutingConfig(data.toString("utf8")));
      } finally {
        await file.close();
      }
      // The 2.x schema uses providers. OpenCode also migrates legacy provider declarations.
      for (const [provider, details] of [
        ...Object.entries(object(config.provider)),
        ...Object.entries(object(config.providers)),
      ]) {
        if (
          !/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/u.test(provider) ||
          (Array.isArray(config.enabled_providers) &&
            !config.enabled_providers.includes(provider)) ||
          (Array.isArray(config.disabled_providers) && config.disabled_providers.includes(provider))
        )
          continue;
        const entry = object(details);
        if (entry.disabled === true) continue;
        for (const [name, raw] of Object.entries(object(entry.models))) {
          if (
            !/^[A-Za-z0-9_][A-Za-z0-9_./:@+-]*$/u.test(name) ||
            (Array.isArray(entry.whitelist) && !entry.whitelist.includes(name)) ||
            (Array.isArray(entry.blacklist) && entry.blacklist.includes(name))
          )
            continue;
          const value = object(raw);
          if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
          const id = decodeProviderModelId(provider + "/" + name);
          if (
            value.disabled === true ||
            value.enabled === false ||
            object(value.capabilities).tools === false ||
            value.tool_call === false ||
            value.status === "deprecated"
          ) {
            models.delete(id);
            continue;
          }
          const label =
            typeof value.name === "string" && /^[\p{L}\p{N} ._:/()+-]+$/u.test(value.name)
              ? value.name.trim() || name
              : name;
          models.set(id, {
            id,
            displayName: label + " · Project",
            source: "manual",
            verification: "unverified",
            reasoning: "unavailable",
            inputModalities: ["text"],
            options: [],
          });
        }
      }
    } catch {
      continue;
    }
  }
  return [...models.values()];
}
