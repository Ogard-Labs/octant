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
  | { readonly mode: "invalid" | "off"; readonly pilotRequired: boolean }
  | { readonly mode: "on"; readonly pilotRequired: false }
  | {
      readonly mode: "pilot";
      readonly pilotRequired: true;
      readonly deviceIds: ReadonlySet<string>;
    };

function privateFile(path: string, maxBytes: number) {
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!file) return "absent";
  if (
    !file.isFile() ||
    file.size > maxBytes ||
    (process.platform !== "win32" && ((file.mode & 0o077) !== 0 || file.uid !== process.getuid?.()))
  )
    return "invalid";
  return "present";
}

/** A local restriction, never authority. Existing hosts still use their own sender switch and grants. */
export function loadPushAudience(dataDirectory: string): PushAudience {
  const path = join(dataDirectory, "remote", "push-audience.json");
  // The empty guard lives independently of the audience. Losing either one
  // must never widen an active pilot to all pairs or restore forwarding.
  let pilotRequired = false;
  try {
    const guard = privateFile(join(dataDirectory, "remote", "push-pilot-required"), 0);
    pilotRequired = guard !== "absent";
    const file = privateFile(path, 16_384);
    if (guard === "invalid" || file === "invalid") return { mode: "invalid", pilotRequired };
    const policy =
      file === "absent" ? { mode: "on" as const } : decodeAudience(readFileSync(path, "utf8"));
    if (policy.mode === "off") return { mode: "off", pilotRequired };
    if (policy.mode === "on")
      return pilotRequired ? { mode: "invalid", pilotRequired } : { mode: "on", pilotRequired };
    if (!pilotRequired) return { mode: "invalid", pilotRequired };
    const deviceIds = new Set<string>(policy.deviceIds);
    return deviceIds.size > 0 && deviceIds.size === policy.deviceIds.length
      ? { mode: "pilot", pilotRequired, deviceIds }
      : { mode: "invalid", pilotRequired };
  } catch {
    return { mode: "invalid", pilotRequired };
  }
}

export function permitsPush(audience: PushAudience, deviceId: string): boolean {
  return audience.mode === "on" || (audience.mode === "pilot" && audience.deviceIds.has(deviceId));
}
