import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { useCallback, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { Text } from "../../ui/Text";
import {
  changeMobileDefaultLevel,
  changeMobileProjectLevel,
  loadMobileDefaultLevels,
  mobileDefaultLevel,
  mobileProjectLevel,
  mobileDefaultLevelChoices,
  type MobileDefaultLevels,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { useTheme } from "../../../design-system/theme";
import type { FullAccessWarningStore } from "../../hosts/fullAccessWarningStore";
import { radii, space as mobileSpacing } from "../../../design-system/tokens";
import { LevelChoices } from "./ThreadLevelPanel";
import { t } from "../../language/translate";

export interface DefaultLevelsPanelProps {
  /** What the host said of this session; a restricted session is shown nothing. */
  readonly actsAsHostPerson: boolean;
  readonly mode: FolderBoundRoute;
  /** The Project the open thread belongs to. */
  readonly projectId: string;
  readonly transport: MobileRemoteTransport;
  readonly warnings: FullAccessWarningStore;
}

/**
 * The mode new threads start in, for the open thread's Project and for this
 * host, set from a phone the host's own person paired as a local window sets
 * them (maintainer decision, 2026-11-12). Closed until asked for, so a thread
 * opens without two more host reads.
 */
export function DefaultLevelsPanel(props: DefaultLevelsPanelProps) {
  const { colors } = useTheme();
  const { transport, mode, projectId } = props;
  const [open, setOpen] = useState(false);
  const [levels, setLevels] = useState<MobileDefaultLevels | "unreadable">();

  const load = useCallback(async () => {
    setLevels((await loadMobileDefaultLevels({ transport, mode, projectId })) ?? "unreadable");
  }, [transport, mode, projectId]);
  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  if (!props.actsAsHostPerson) return null;
  if (!open) {
    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => setOpen(true)}
        style={{
          padding: mobileSpacing.md,
          borderWidth: 1,
          borderColor: colors.edge,
          backgroundColor: colors.control,
          borderRadius: radii.sm,
        }}
        testID="mobile-default-levels-open"
      >
        <Text style={{ color: colors.textPrimary }}>{t("Project and default access")}</Text>
      </Pressable>
    );
  }
  if (levels === undefined) return null;
  if (levels === "unreadable") {
    return (
      <Text accessibilityLiveRegion="polite" style={{ color: colors.textSecondary }}>
        {t("The Project and default access could not be read from the host.")}
      </Text>
    );
  }
  const { project, defaults } = levels;
  return (
    <View style={{ gap: mobileSpacing.md }} testID="mobile-default-levels">
      {project === undefined ? null : (
        <LevelChoices
          choices={mobileDefaultLevelChoices(project.accessLimit)}
          current={mobileProjectLevel(project)}
          hostId={transport.hostId}
          onChanged={() => void load()}
          onPick={(level) => changeMobileProjectLevel({ transport, project, level })}
          testID="mobile-project-level"
          title={project.name}
          warnings={props.warnings}
          withoutLevelLabel={t("Follows the default")}
        />
      )}
      {defaults === undefined ? null : (
        <LevelChoices
          choices={mobileDefaultLevelChoices()}
          current={mobileDefaultLevel(defaults)}
          hostId={transport.hostId}
          onChanged={() => void load()}
          onPick={async (level) =>
            level === undefined
              ? { status: "refused", message: t("The default always has an access level.") }
              : changeMobileDefaultLevel({ transport, subject: defaults, level })
          }
          testID="mobile-default-level"
          title={t("New threads on this host")}
          warnings={props.warnings}
        />
      )}
    </View>
  );
}
