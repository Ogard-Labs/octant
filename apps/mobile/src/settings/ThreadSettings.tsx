import { useState } from "react";
import { Alert, StyleSheet, View } from "react-native";
import type { MobileThreadDetail } from "@octant/contracts";
import { useTheme } from "../../design-system";
import { useAppearance } from "../appearance/AppearanceContext";
import { ActivityChoices } from "../inbox/ActivityChoices";
import { ReplyDetailDefaults } from "../inbox/ReplyDetailChoice";
import { RowDensityChoice } from "../inbox/RowDensityChoice";
import { sayViewsNotSaved, ThreadDetailChoices } from "../inbox/ThreadDetailChoices";
import { shownArrangement } from "../inbox/threadArrangement";
import { useThreadArrangementChoice, useThreadFolders } from "../inbox/useThreadFolders";
import { useThreadViews } from "../inbox/useThreadViews";
import { ChoiceRow } from "../ui/ChoiceRow";
import { ListSection } from "../ui/NativeChrome";
import { SegmentedControl } from "../ui/SegmentedControl";
import { SwitchRow } from "../ui/SwitchRow";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { TurnSendSetting } from "./TurnSendSetting";
import { t } from "../language/translate";

/** The same choices as Thread views, a thread's details and Overview's own menu, in one place. */
export function ThreadSettings() {
  const { colors } = useTheme();
  const { preferences, setThreadArrangement } = useAppearance();
  const { demo, save, sources } = useThreadViews();
  const foldersOn = useThreadFolders().on;
  const arrangementChoice = useThreadArrangementChoice(setThreadArrangement);
  return (
    <>
      <ListSection
        title={t("Thread list")}
        footer={t("Open Thread views in Threads to manage saved filters and collections.")}
      >
        <View style={[styles.arrangement, { borderBottomColor: colors.hairline }]}>
          <SegmentedControl
            onSelect={arrangementChoice.select}
            optionTestID={(id) => `mobile-settings-arrangement-${id}`}
            options={arrangementChoice.options}
            selected={shownArrangement(preferences.threadArrangement, foldersOn)}
          />
        </View>
        <RowDensityChoice />
      </ListSection>
      <FolderSwitches />
      <RowDetails
        demo={demo}
        layout={preferences.threadArrangement === "projects" ? "projects" : "activity"}
        save={save}
        sources={sources}
      />
      <ReplyDetailDefaults computers={sources} />
      <TurnSendSetting />
      <ListSection title={t("Overview shows")} footer={t("Decisions always appear first.")}>
        <ActivityChoices last />
      </ListSection>
    </>
  );
}

/** Whether each computer keeps groups. The choice is that computer's, for every device. */
function FolderSwitches() {
  const { computers, turn } = useThreadFolders();
  const [asked, setAsked] = useState<ReadonlyMap<string, boolean>>(new Map());
  if (computers.length === 0) return null;
  const change = async (hostId: string, on: boolean) => {
    if (asked.has(hostId)) return;
    setAsked((held) => new Map(held).set(hostId, on));
    const failed = await turn(hostId, on);
    setAsked((held) => new Map([...held].filter(([id]) => id !== hostId)));
    if (failed !== undefined) Alert.alert(t("Couldn’t save the change"), failed);
  };
  return (
    <ListSection
      title={t("Thread groups")}
      footer={t(
        "Hold a thread to move it to a group of your own. Choosing Groups for the thread list turns this on, and turning it off keeps the groups. Saved on the computer for all your devices.",
      )}
    >
      {computers.map(({ hostId, label, on }) => (
        <SwitchRow
          key={hostId}
          label={computers.length === 1 ? t("Groups") : formatScreenshotSafeLabel(label)}
          onValueChange={(next) => void change(hostId, next)}
          testID={`mobile-settings-folders-${hostId}`}
          value={asked.get(hostId) ?? on}
        />
      ))}
    </ListSection>
  );
}

/**
 * What each thread's row shows. A computer keeps its own choices for all its
 * paired devices, one set for the list and one for the list by Project.
 */
function RowDetails(props: {
  readonly layout: "activity" | "projects";
  readonly demo: boolean;
  readonly sources: ReturnType<typeof useThreadViews>["sources"];
  readonly save: ReturnType<typeof useThreadViews>["save"];
}) {
  const { layout } = props;
  const known = props.sources.filter(({ views }) => views !== undefined);
  const [chosen, setChosen] = useState<string>();
  const [pending, setPending] = useState(false);
  const source = known.find(({ transport }) => transport.hostId === chosen) ?? known[0];
  const views = source?.views;
  if (source === undefined || views === undefined) return null;
  const change = async (hidden: ReadonlyArray<MobileThreadDetail>) => {
    setPending(true);
    try {
      await props.save(source.transport, views, {
        ...views,
        hidden: { ...views.hidden, [layout]: hidden },
      });
    } catch (error) {
      sayViewsNotSaved(error);
    } finally {
      setPending(false);
    }
  };
  return (
    <ListSection
      title={t("Each thread shows")}
      footer={
        props.demo
          ? t("The title and status always show. Changes stay in this demo.")
          : t("The title and status always show. Saved on the computer for all your devices.")
      }
    >
      {known.length > 1 ? (
        <ChoiceRow
          divider
          label={t("Threads from")}
          onSelect={setChosen}
          options={known.map(({ label, transport }) => ({ id: transport.hostId, label }))}
          selected={source.transport.hostId}
          testID="mobile-settings-details-computer"
          title={t("Computer")}
        />
      ) : null}
      <ThreadDetailChoices
        disabled={pending}
        hidden={views.hidden[layout]}
        onChange={(hidden) => void change(hidden)}
      />
    </ListSection>
  );
}

const styles = StyleSheet.create({
  arrangement: { padding: 10, borderBottomWidth: StyleSheet.hairlineWidth },
});
