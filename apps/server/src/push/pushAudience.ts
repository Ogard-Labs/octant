import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DeviceId } from "@octant/contracts";
import { Schema } from "effect";

const decodeAudience = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({ mode: Schema.Literal("off") }),
      Schema.Struct({ mode: Schema.Literal("on") }),
      Schema.Struct({ mode: Schema.Literal("pilot"), deviceIds: Schema.Array(DeviceId) }),
    ]),
  ),
  { onExcessProperty: "error" },
);

export type PushAudience =
  | { readonly mode: "invalid" | "off" | "on" }
  | { readonly mode: "pilot"; readonly deviceIds: ReadonlySet<string> };

/** A local restriction, never authority. Existing hosts still use their own sender switch and grants. */
export function loadPushAudience(dataDirectory: string): PushAudience {
  const path = join(dataDirectory, "remote", "push-audience.json");
  try {
    const file = lstatSync(path, { throwIfNoEntry: false });
    if (!file) return { mode: "on" };
    if (
      !file.isFile() ||
      file.size > 16384 ||
      (process.platform !== "win32" &&
        ((file.mode & 0o077) !== 0 || file.uid !== process.getuid?.()))
    )
      return { mode: "invalid" };
    const policy = decodeAudience(readFileSync(path, "utf8"));
    if (policy.mode !== "pilot") return policy;
    const deviceIds = new Set<string>(policy.deviceIds);
    return deviceIds.size > 0 && deviceIds.size === policy.deviceIds.length
      ? { mode: "pilot", deviceIds }
      : { mode: "invalid" };
  } catch {
    return { mode: "invalid" };
  }
}

export function permitsPush(audience: PushAudience, deviceId: string): boolean {
  return audience.mode === "on" || (audience.mode === "pilot" && audience.deviceIds.has(deviceId));
}
