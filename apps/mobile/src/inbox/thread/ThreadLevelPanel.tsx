import { useState } from "react";
import { Alert, Pressable, View } from "react-native";
import { Text } from "../../ui/Text";
import type { PermissionMode } from "@octant/contracts";
import {
  changeMobileThreadLevel,
  mobileThreadLevel,
  mobileThreadLevelChoices,
  MOBILE_FULL_ACCESS_WARNING,
  type MobileRemoteTransport,
  type MobileThreadLevelChange,
  type MobileThreadLevelSubject,
} from "@octant/client-runtime";
import { accessLevelName } from "@octant/domain/access-level-names";
import { useTheme } from "../../../design-system/theme";
import type { FullAccessWarningStore } from "../../hosts/fullAccessWarningStore";
import { radii, space as mobileSpacing } from "../../../design-system/tokens";
import { t, tShared } from "../../language/translate";

export interface ThreadLevelPanelProps {
  /** What the host said of this session; a restricted session is shown nothing. */
  readonly actsAsHostPerson: boolean;
  readonly subject: MobileThreadLevelSubject;
  readonly transport: MobileRemoteTransport;
  readonly warnings: FullAccessWarningStore;
  /** The host took a change; the caller reads the thread again. */
  readonly onChanged: () => void;
}

export interface LevelChoicesProps {
  readonly testID: string;
  /** What the level belongs to, as the heading names it. */
  readonly title: string;
  /** Absent for a Project that follows the default. */
  readonly current: PermissionMode | undefined;
  readonly choices: ReadonlyArray<PermissionMode>;
  readonly hostId: string;
  /** Remembers, per host and across app runs, that the Full access warning was accepted. */
  readonly warnings: FullAccessWarningStore;
  /** Set where no level is a choice of its own: a Project returning to the default. */
  readonly withoutLevelLabel?: string;
  readonly onPick: (level: PermissionMode | undefined) => Promise<MobileThreadLevelChange>;
  readonly onChanged: () => void;
}

/**
 * One level and the modes it can change to. A pick goes straight to the host
 * as a window's does, after the one-time Full access warning.
 */
export function LevelChoices(props: LevelChoicesProps) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();

  const apply = async (level: PermissionMode | undefined) => {
    setBusy(true);
    setMessage(undefined);
    const result = await props.onPick(level);
    setBusy(false);
    if (result.status === "changed") props.onChanged();
    else setMessage(result.message);
  };
  const choose = async (level: PermissionMode) => {
    if (level === "full-access" && !(await props.warnings.acknowledged(props.hostId))) {
      // The system's alert, so the warning cannot be scrolled past or missed.
      Alert.alert(tShared(accessLevelName("full-access")), MOBILE_FULL_ACCESS_WARNING, [
        { text: t("Cancel"), style: "cancel" },
        {
          text: t("Use Full access"),
          style: "destructive",
          onPress: () => {
            void props.warnings.acknowledge(props.hostId);
            void apply("full-access");
          },
        },
      ]);
      return;
    }
    await apply(level);
  };
  const button = (key: string, label: string, act: () => void) => (
    <Pressable
      key={key}
      accessibilityRole="button"
      accessibilityState={{ disabled: busy }}
      disabled={busy}
      onPress={act}
      style={{
        padding: mobileSpacing.md,
        borderWidth: 1,
        borderColor: colors.edge,
        backgroundColor: colors.control,
        borderRadius: radii.sm,
        opacity: busy ? 0.5 : 1,
      }}
    >
      <Text style={{ color: colors.textPrimary }}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={{ gap: mobileSpacing.sm }} testID={props.testID}>
      <Text style={{ color: colors.textPrimary, fontWeight: "600" }}>
        {`${props.title}: ${
          props.current === undefined
            ? (props.withoutLevelLabel ?? "")
            : tShared(accessLevelName(props.current))
        }`}
      </Text>
      {props.choices
        .filter((level) => level !== props.current)
        .map((level) => button(level, tShared(accessLevelName(level)), () => void choose(level)))}
      {props.withoutLevelLabel === undefined || props.current === undefined
        ? null
        : button("without-level", props.withoutLevelLabel, () => void apply(undefined))}
      {message === undefined ? null : (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.textSecondary }}>
          {tShared(message)}
        </Text>
      )}
    </View>
  );
}

/**
 * The mode a folder or checkout thread runs in, set from a phone the host's own
 * person paired. The owner recovery panel remains for a hub's named owners,
 * whose device is not a person-paired one.
 */
export function ThreadLevelPanel(props: ThreadLevelPanelProps) {
  if (!props.actsAsHostPerson) return null;
  const { subject, transport } = props;
  return (
    <LevelChoices
      choices={mobileThreadLevelChoices()}
      current={mobileThreadLevel(subject)}
      hostId={transport.hostId}
      onChanged={props.onChanged}
      onPick={async (level) =>
        level === undefined
          ? { status: "refused", message: t("A thread always has an access level.") }
          : changeMobileThreadLevel({ transport, subject, level })
      }
      testID="mobile-thread-level"
      title={t("Access")}
      warnings={props.warnings}
    />
  );
}
