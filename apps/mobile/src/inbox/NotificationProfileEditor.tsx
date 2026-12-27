import { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";
import { Schema } from "effect";
import {
  readMobilePushStatus,
  saveMobilePushViewProfiles,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { RemotePushViewProfile, type RemotePushViewProfiles } from "@octant/contracts";
import { radii, space, typography, useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { Text, TextInput } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import type { useThreadViews } from "./useThreadViews";
import { t, withinSentence } from "../language/translate";

type SharedViews = Pick<ReturnType<typeof useThreadViews>, "sources" | "demo">;
interface Member {
  readonly hostId: string;
  readonly filterId: string;
}
interface Target {
  readonly transport: MobileRemoteTransport;
  readonly label: string;
  readonly ids: ReadonlySet<string>;
}
interface Registration extends Target {
  readonly profiles: RemotePushViewProfiles;
  readonly updatedAt: string;
}

const demoProfiles = new WeakMap<MobileRemoteTransport, RemotePushViewProfiles>();
const validate = Schema.is(RemotePushViewProfile);
const completions = [
  ["immediate", t("Individual")],
  ["grouped", t("Grouped")],
  ["off", t("Off")],
] as const;

async function readRegistration(target: Target, demo: boolean): Promise<Registration | string> {
  if (demo) return { ...target, profiles: demoProfiles.get(target.transport) ?? [], updatedAt: "" };
  const status = await readMobilePushStatus(target.transport);
  if (
    status.status === "update-host" ||
    (status.status === "ready" &&
      status.push.status === "available" &&
      status.push.viewProfiles === undefined)
  ) {
    return t`Update Octant on ${target.label} to edit notification profiles.`;
  }
  if (status.status !== "ready") return t`Check your connection and access to ${target.label}.`;
  if (status.push.status !== "available" || !status.push.viewProfiles) {
    return t`Turn on phone notifications for ${target.label} in Settings first.`;
  }
  return { ...target, ...status.push.viewProfiles };
}

export function NotificationProfileEditor(props: {
  readonly shared: SharedViews;
  readonly members: ReadonlyArray<Member>;
  readonly onClose: () => void;
}) {
  const { colors } = useTheme();
  const { demo, sources } = props.shared;
  // Bind the editor to the original pairing, even if a computer with the
  // same host ID reconnects under a different session while it is open.
  const [targets] = useState(() =>
    sources.flatMap(({ transport, label }) => {
      const ids = new Set(
        props.members.filter((m) => m.hostId === transport.hostId).map((m) => m.filterId),
      );
      return ids.size ? [{ transport, label: formatScreenshotSafeLabel(label), ids }] : [];
    }),
  );
  const [registrations, setRegistrations] = useState<ReadonlyArray<Registration>>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [mixed, setMixed] = useState(false);
  const [draft, setDraft] = useState<RemotePushViewProfile>();
  const valid =
    props.members.length > 0 &&
    props.members.every((member) => {
      const target = targets.find(
        (t) => t.transport.hostId === member.hostId && t.ids.has(member.filterId),
      );
      return (
        target &&
        sources
          .find((s) => s.transport === target.transport)
          ?.views?.filters.some((f) => f.id === member.filterId)
      );
    });
  useEffect(() => {
    if (!valid) return;
    let active = true;
    void Promise.all(targets.map((target) => readRegistration(target, demo))).then((results) => {
      if (!active) return;
      const failure = results.find((result) => typeof result === "string");
      if (failure) {
        setError(failure);
        return;
      }
      const loaded = results.filter((result) => typeof result !== "string");
      const choices = loaded.flatMap(({ profiles, ids }) =>
        Array.from(ids, (id) => profiles.find((p) => p.filterId === id)?.profile),
      );
      const different = choices.some(
        (choice) => JSON.stringify(choice) !== JSON.stringify(choices[0]),
      );
      setMixed(different);
      setDraft(different ? undefined : choices[0]);
      setRegistrations(loaded);
    });
    return () => {
      active = false;
    };
  }, [demo, targets, valid]);

  async function save() {
    if (!valid || !registrations || pending) return;
    setPending(true);
    const failed = await Promise.all(
      registrations.map(async ({ transport, label, profiles, updatedAt, ids }) => {
        const next = profiles.filter((entry) => !ids.has(entry.filterId));
        if (draft) for (const filterId of ids) next.push({ filterId, profile: draft });
        try {
          if (demo) demoProfiles.set(transport, next);
          else await saveMobilePushViewProfiles(transport, updatedAt, next);
          return undefined;
        } catch {
          return label;
        }
      }),
    );
    setPending(false);
    const labels = failed.filter((label) => label !== undefined);
    if (!labels.length) props.onClose();
    else
      setError(
        labels.length < registrations.length
          ? t`Some changes were saved. Couldn’t confirm changes for ${labels.join(", ")}. Reopen the profile to review the latest settings.`
          : t`Couldn’t confirm changes for ${labels.join(", ")}. Reopen the profile to review the latest settings.`,
      );
  }

  const hours = draft?.quietHours;
  const invalidTime = draft !== undefined && !validate(draft);
  const unavailable = !valid
    ? t("Reconnect all computers and check that each saved view still exists.")
    : error;
  const disabled = pending || !!unavailable || !registrations;
  const update = (profile: RemotePushViewProfile | undefined) => {
    setMixed(false);
    setDraft(profile);
  };
  return (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingVertical: space.md }}
      testID="mobile-profile-editor"
    >
      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: space.sm,
          marginHorizontal: space.md,
          marginBottom: space.md,
        }}
      >
        <ToolButton
          label={unavailable ? t("Back") : t("Cancel")}
          testID="mobile-profile-cancel"
          disabled={pending}
          onPress={props.onClose}
        />
        <ToolButton
          label={pending ? t("Saving…") : t("Save profile")}
          primary
          testID="mobile-profile-save"
          disabled={disabled || mixed || invalidTime}
          onPress={() => void save()}
        />
      </View>
      {unavailable || !registrations ? (
        <ListNote text={unavailable ?? t("Loading notifications…")} last />
      ) : (
        <>
          <ListNote
            last
            text={
              mixed
                ? t(
                    "These views have different profiles. Choose one to replace them all on this device.",
                  )
                : props.members.length > 1
                  ? t`Applies to all ${props.members.length} saved views in this collection on this device.`
                  : t(
                      "Applies to this view on this device. Alerts turned off in Settings stay off.",
                    )
            }
          />
          <ListSection
            title={t("Completions")}
            footer={t(
              "Grouped alerts combine completions for one minute on each computer. If profiles overlap, the earliest alert wins.",
            )}
          >
            {completions.map(([id, label]) => (
              <ListRow
                key={id}
                label={label}
                disabled={pending}
                testID={`mobile-profile-${id}`}
                onPress={() => update({ ...draft, completions: id })}
                accessory={draft?.completions === id ? "check" : "none"}
                last={id === "off"}
              />
            ))}
          </ListSection>
          <ListSection
            title={t("Quiet hours")}
            footer={
              invalidTime
                ? t("Enter two different times in 24-hour format.")
                : t(
                    "Uses each computer’s local time. Quiet hours silence matching thread alerts until the end time.",
                  )
            }
          >
            <ListRow
              label={t("Quiet hours")}
              testID="mobile-profile-quiet"
              value={hours ? t("On") : t("Off")}
              disabled={pending}
              last={!hours}
              accessory="none"
              onPress={() => {
                const choice = draft?.completions ?? "immediate";
                update(
                  hours
                    ? { completions: choice }
                    : {
                        completions: choice,
                        quietHours: { start: "22:00", end: "07:00", immediateDecisions: true },
                      },
                );
              }}
            />
            {hours && draft ? (
              <>
                <View
                  style={{
                    flexDirection: "row",
                    flexWrap: "wrap",
                    gap: space.md,
                    padding: space.md,
                  }}
                >
                  {(["start", "end"] as const).map((field) => {
                    const label = field === "start" ? t("From") : t("Until");
                    return (
                      <View key={field} style={{ flexGrow: 1, gap: space.xs }}>
                        <Text
                          style={{
                            color: colors.textSecondary,
                            fontSize: typography.detail.fontSize,
                          }}
                        >
                          {label}
                        </Text>
                        <TextInput
                          accessibilityLabel={t`Quiet hours ${withinSentence(label)}, 24-hour time`}
                          testID={`mobile-profile-${field}`}
                          value={hours[field]}
                          editable={!pending}
                          keyboardType="number-pad"
                          selectTextOnFocus
                          maxLength={5}
                          onChangeText={(text) => {
                            const digits = text.replace(/\D/g, "").slice(0, 4);
                            update({
                              ...draft,
                              quietHours: {
                                ...hours,
                                [field]:
                                  digits.length > 2
                                    ? digits.slice(0, 2) + ":" + digits.slice(2)
                                    : digits,
                              },
                            });
                          }}
                          style={{
                            color: colors.textPrimary,
                            backgroundColor: colors.control,
                            borderRadius: radii.sm,
                            padding: space.sm,
                            fontSize: typography.body.fontSize,
                            fontVariant: ["tabular-nums"],
                          }}
                        />
                      </View>
                    );
                  })}
                </View>
                <ListRow
                  label={t("Immediate decisions")}
                  detail={t("Allow approvals and questions")}
                  value={hours.immediateDecisions ? t("On") : t("Off")}
                  testID="mobile-profile-decisions"
                  disabled={pending}
                  accessory="none"
                  last
                  onPress={() =>
                    update({
                      ...draft,
                      quietHours: { ...hours, immediateDecisions: !hours.immediateDecisions },
                    })
                  }
                />
              </>
            ) : null}
          </ListSection>
          <ListSection
            footer={
              demo
                ? t("Changes stay in this demo.")
                : t("Your computer’s notification settings still apply.")
            }
          >
            <ListRow
              label={t("Use default settings")}
              testID="mobile-profile-default"
              disabled={pending}
              accessory={!mixed && !draft ? "check" : "none"}
              last
              onPress={() => update(undefined)}
            />
          </ListSection>
        </>
      )}
    </ScrollView>
  );
}
