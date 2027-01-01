import type { NativeHarnessSlotCandidate, ProviderReadiness } from "@octant/contracts";
import { findPickerModel, type PickerGroup } from "@octant/domain";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import { formatClockTime, type TimestampFormatPreference } from "../theme/timestampFormat";
import { isConstrained, roomOf } from "../usage/providerRoom";
import { useProviderRooms } from "../usage/useProviderRooms";
import { roleRunsAgents } from "./modelRoleOptions";
import type { ModelRolePresentation } from "./modelRoles";

export interface ModelRoleTag {
  readonly key: "missing" | "off" | "images" | "unready" | "limit" | "near";
  readonly text: string;
}

function when(
  isoTime: string | undefined,
  timestampFormat?: TimestampFormatPreference,
): string | undefined {
  if (isoTime === undefined) return undefined;
  const at = new Date(isoTime);
  return Number.isNaN(at.getTime())
    ? undefined
    : formatClockTime(at, { timeStyle: "short" }, timestampFormat);
}

/**
 * What the window already knows about a role's model: its name, and the plain
 * tags for what it can do or what keeps it from running. The editable list and
 * the read-only line both read it here, so they cannot disagree.
 */
export function useModelRoleFacts(props: {
  readonly role: ModelRolePresentation;
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly readiness?: ReadonlyMap<string, ProviderReadiness>;
}) {
  const rooms = useProviderRooms();
  const timestampFormat = useTimestampFormat();
  const pickerOf = (candidate: NativeHarnessSlotCandidate) =>
    findPickerModel(props.groups, {
      providerInstanceId: candidate.providerInstanceId,
      modelId: candidate.modelId,
    });
  const nameOf = (candidate: NativeHarnessSlotCandidate) =>
    pickerOf(candidate)?.model.displayName ?? String(candidate.modelId);
  const tagsOf = (candidate: NativeHarnessSlotCandidate): ReadonlyArray<ModelRoleTag> => {
    const picker = pickerOf(candidate);
    const group = props.groups.find(
      (entry) => String(entry.instance.id) === String(candidate.providerInstanceId),
    );
    const out: ModelRoleTag[] = [];
    const readiness =
      props.readiness?.get(String(candidate.providerInstanceId)) ?? group?.readiness;
    const unready =
      readiness === "unauthenticated"
        ? "Not signed in"
        : readiness === "unavailable" || readiness === "incompatible"
          ? "Not ready"
          : undefined;
    if (picker === undefined && unready === undefined) {
      out.push({ key: "missing", text: "Not offered by a ready provider" });
    }
    if (group?.threadsOff === true && roleRunsAgents(props.role.id)) {
      out.push({ key: "off", text: "Octant Harness is off" });
    }
    if (picker?.model.inputModalities.includes("image")) {
      out.push({ key: "images", text: "Reads images" });
    }
    if (unready !== undefined) out.push({ key: "unready", text: unready });
    const room = roomOf(rooms, String(candidate.providerInstanceId));
    if (room.standing === "limited") {
      const until = when(room.resetsAt, timestampFormat);
      out.push({
        key: "limit",
        text: until === undefined ? "At usage limit" : `At usage limit until ${until}`,
      });
    } else if (isConstrained(room)) {
      out.push({ key: "near", text: "Near its usage limit" });
    }
    return out;
  };
  return { pickerOf, nameOf, tagsOf };
}
