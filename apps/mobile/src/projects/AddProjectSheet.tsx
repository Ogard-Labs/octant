import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, View } from "react-native";
import {
  addMobileProject,
  MOBILE_PROJECT_NAME_MAX,
} from "@octant/client-runtime/mobile-project-client";
import { radii, space, typography, useTheme } from "../../design-system";
import { HostFolderBrowser, type ChosenHostFolder } from "../hosts/HostFolderBrowser";
import { useMobileThreadActions } from "../inbox/MobileThreadsContext";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { BottomSheet } from "../ui/BottomSheet";
import { ChoicePill } from "../ui/ChoicePill";
import { fieldPaint } from "../ui/fieldPaint";
import { hapticFailure, hapticSuccess } from "../ui/haptics";
import { Icon } from "../ui/Icon";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { SwitchRow } from "../ui/SwitchRow";
import { Text, TextInput } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { ADD_PROJECT_COPY, FOLDER_BROWSER_COPY } from "./addProjectCopy";
import type { ProjectComputer } from "./useProjectComputers";
import { t, tShared } from "../language/translate";

/** A folder just added, or the Project already bound to it. */
export interface OpenableProject {
  readonly hostId: string;
  readonly projectId: string;
  readonly mode: typeof THREAD_ROUTE.checkout;
}

/** The folder is already a Project. Let the person choose whether to open it. */
interface Outcome {
  readonly text: string;
  readonly open: OpenableProject;
}

/**
 * Add a folder on the paired computer, irrespective of the thread in front.
 * One sheet with one page at a time, since the system shows
 * no sheet over a sheet that is still leaving.
 */
export function AddProjectSheet(props: {
  readonly visible: boolean;
  readonly computers: ReadonlyArray<ProjectComputer>;
  /** The computer the person was looking at, chosen first where it may be. */
  readonly startsOn?: string | undefined;
  readonly onClose: () => void;
  /** Opens a Project just added, or the one that already holds the folder. */
  readonly onOpen: (project: OpenableProject) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState<"form" | "folder">("form");
  const [hostId, setHostId] = useState<string>();
  const initial =
    props.startsOn && props.startsOn !== "all" ? props.startsOn : props.computers[0]?.hostId;
  const computer = props.computers.find((entry) => entry.hostId === (hostId ?? initial));
  // A changing list of reachable computers must never redirect a folder choice.
  useEffect(() => {
    if (props.visible && !hostId && initial) setHostId(initial);
  }, [props.visible, hostId, initial]);
  return (
    <BottomSheet
      dismissible={!busy}
      onClose={props.onClose}
      onGone={() => {
        setPage("form");
        setHostId(undefined);
      }}
      size="full"
      testID="mobile-add-project"
      title={
        page === "folder" && computer !== undefined
          ? FOLDER_BROWSER_COPY.title(computer.label)
          : ADD_PROJECT_COPY.addProject
      }
      visible={props.visible}
    >
      {props.visible && !computer ? (
        <ListSection title={ADD_PROJECT_COPY.computer} testID="mobile-add-project-no-computer">
          <ListNote
            text={t(
              "Reconnect the selected computer with Full access, or choose another computer.",
            )}
          />
          {props.computers.map((other, index) => (
            <ListRow
              key={other.hostId}
              label={other.label}
              testID={`mobile-add-project-switch-${other.hostId}`}
              onPress={() => {
                setPage("form");
                setHostId(other.hostId);
              }}
              last={index === props.computers.length - 1}
            />
          ))}
        </ListSection>
      ) : props.visible && computer !== undefined ? (
        <AddProjectForm
          {...props}
          busy={busy}
          computer={computer}
          onBusy={setBusy}
          onComputer={setHostId}
          onPage={setPage}
          page={page}
        />
      ) : null}
    </BottomSheet>
  );
}

function AddProjectForm(props: {
  readonly computers: ReadonlyArray<ProjectComputer>;
  readonly computer: ProjectComputer;
  readonly onComputer: (hostId: string) => void;
  readonly page: "form" | "folder";
  readonly onPage: (page: "form" | "folder") => void;
  readonly busy: boolean;
  readonly onBusy: (busy: boolean) => void;
  readonly onClose: () => void;
  readonly onOpen: (project: OpenableProject) => void;
}) {
  const { colors } = useTheme();
  const { refresh } = useMobileThreadActions();
  const { busy, computer, onBusy, onPage } = props;
  const [name, setName] = useState("");
  // The folder names the Project until the person does.
  const [named, setNamed] = useState(false);
  const [folder, setFolder] = useState<ChosenHostFolder>();
  const [initializeGit, setInitializeGit] = useState(true);
  const [failure, setFailure] = useState<string>();
  const [outcome, setOutcome] = useState<Outcome>();
  const generation = useRef(0);
  useEffect(() => {
    setFolder(undefined);
    setOutcome(undefined);
    setFailure(undefined);
    onPage("form");
    return () => {
      generation.current += 1;
      onBusy(false);
    };
  }, [computer.transport, onBusy, onPage]);

  // The folder receipt belongs to the computer that issued it.
  const forgetFolder = () => {
    setFolder(undefined);
    if (!named) setName("");
  };
  const trimmed = name.trim();
  const tooLong = trimmed.length > MOBILE_PROJECT_NAME_MAX;
  const ready = trimmed !== "" && !tooLong && folder !== undefined;

  const add = async () => {
    if (!ready || busy) return;
    const current = generation.current;
    onBusy(true);
    setFailure(undefined);
    const answer = await addMobileProject(computer.transport, {
      kind: THREAD_ROUTE.checkout,
      name: trimmed,
      receiptId: folder.receiptId,
      initializeGit,
    });
    if (answer.status === "created" || answer.status === "already-added") void refresh();
    if (current !== generation.current) return;
    onBusy(false);
    if (answer.status === "created" || answer.status === "already-added") {
      hapticSuccess();
      const project = formatScreenshotSafeLabel(answer.name);
      const open: OpenableProject = {
        hostId: computer.hostId,
        projectId: answer.projectId,
        mode: THREAD_ROUTE.checkout,
      };
      if (answer.status === "already-added") {
        setOutcome({
          text: ADD_PROJECT_COPY.alreadyAdded(
            formatScreenshotSafeLabel(folder.displayName),
            project,
            computer.label,
          ),
          open,
        });
        return;
      }
      AccessibilityInfo.announceForAccessibility(ADD_PROJECT_COPY.added(project));
      props.onClose();
      props.onOpen(open);
      return;
    }
    hapticFailure();
    // The receipt is spent by the attempt, so the folder is chosen again. The
    // name stays, whoever gave it.
    setFolder(undefined);
    setFailure(
      answer.status === "outdated"
        ? ADD_PROJECT_COPY.outdated
        : ADD_PROJECT_COPY.chooseAgain(answer.message),
    );
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        content: { paddingBottom: space.xl, gap: space.sm },
        computer: { alignSelf: "flex-start", marginHorizontal: space.md },
        about: {
          ...typography.detail,
          color: colors.textSecondary,
          paddingHorizontal: space.md,
          paddingBottom: space.sm,
        },
        input: {
          ...fieldPaint(colors),
          minHeight: 44,
          marginHorizontal: space.md,
          paddingHorizontal: space.sm,
          color: colors.textPrimary,
          fontSize: typography.rowLabel.fontSize,
        },
        folder: {
          minHeight: 52,
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          paddingHorizontal: space.md,
        },
        pressed: { backgroundColor: colors.controlPressed },
        folderName: { flex: 1, fontSize: typography.rowLabel.fontSize },
        change: { color: colors.accent, fontSize: typography.detail.fontSize, fontWeight: "500" },
        failure: {
          color: colors.danger,
          fontSize: typography.detail.fontSize,
          paddingHorizontal: space.md,
          paddingBottom: space.sm,
        },
        held: { color: colors.textSecondary, fontSize: typography.detail.fontSize },
        actions: { paddingHorizontal: space.md, gap: space.sm },
        outcome: {
          marginHorizontal: space.md,
          padding: space.md,
          gap: space.md,
          borderRadius: radii.md,
          backgroundColor: colors.control,
        },
        outcomeText: { color: colors.textPrimary, fontSize: typography.body.fontSize },
      }),
    [colors],
  );

  if (outcome !== undefined) {
    const { open } = outcome;
    return (
      <View
        accessibilityLiveRegion="polite"
        style={styles.outcome}
        testID="mobile-add-project-done"
      >
        <Text style={styles.outcomeText}>{outcome.text}</Text>
        <ToolButton
          label={ADD_PROJECT_COPY.openProject}
          onPress={() => {
            props.onClose();
            props.onOpen(open);
          }}
          primary
          testID="mobile-add-project-open"
        />
        <ToolButton
          label={ADD_PROJECT_COPY.done}
          onPress={props.onClose}
          testID="mobile-add-project-close"
        />
      </View>
    );
  }

  if (props.page === "folder") {
    return (
      <HostFolderBrowser
        hint={FOLDER_BROWSER_COPY.projectHint}
        mode={THREAD_ROUTE.checkout}
        onSelected={(chosen) => {
          setFolder(chosen);
          if (!named) setName(chosen.displayName);
          onPage("form");
        }}
        onSelecting={onBusy}
        transport={computer.transport}
      />
    );
  }

  return (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      {props.computers.length > 1 ? (
        <View pointerEvents={busy ? "none" : "auto"} style={styles.computer}>
          <ChoicePill
            onSelect={(next) => {
              if (next === computer.hostId) return;
              props.onComputer(next);
              setFailure(undefined);
              forgetFolder();
            }}
            options={props.computers.map((entry) => ({ id: entry.hostId, label: entry.label }))}
            selected={computer.hostId}
            testID="mobile-add-project-computer"
            title={ADD_PROJECT_COPY.computer}
          />
        </View>
      ) : (
        <Text style={styles.about} testID="mobile-add-project-target">
          {`${ADD_PROJECT_COPY.computer} · ${computer.label}`}
        </Text>
      )}
      <Text style={styles.about}>{ADD_PROJECT_COPY.aboutFolder}</Text>
      <ListSection title={ADD_PROJECT_COPY.folder}>
        <Pressable
          accessibilityLabel={
            folder === undefined
              ? ADD_PROJECT_COPY.chooseFolder
              : `${ADD_PROJECT_COPY.folder}, ${folder.trail ?? folder.displayName}, ${ADD_PROJECT_COPY.changeFolder}`
          }
          accessibilityRole="button"
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={() => {
            setFailure(undefined);
            onPage("folder");
          }}
          style={({ pressed }) => [styles.folder, pressed ? styles.pressed : null]}
          testID="mobile-add-project-folder"
        >
          <Icon color={colors.textSecondary} name="folder-outline" size={18} />
          <Text
            numberOfLines={1}
            style={[
              styles.folderName,
              { color: folder === undefined ? colors.accent : colors.textPrimary },
            ]}
          >
            {folder?.trail ?? folder?.displayName ?? ADD_PROJECT_COPY.chooseFolder}
          </Text>
          {folder === undefined ? (
            <Icon color={colors.textTertiary} name="chevron-forward" size={17} />
          ) : (
            <Text style={styles.change}>{ADD_PROJECT_COPY.changeFolder}</Text>
          )}
        </Pressable>
      </ListSection>
      <ListSection title={ADD_PROJECT_COPY.name}>
        <TextInput
          accessibilityLabel={ADD_PROJECT_COPY.name}
          editable={!busy}
          onChangeText={(next) => {
            setName(next);
            setNamed(next.trim() !== "");
          }}
          placeholder={ADD_PROJECT_COPY.namePlaceholder}
          placeholderTextColor={colors.textTertiary}
          style={styles.input}
          testID="mobile-add-project-name"
          value={name}
        />
      </ListSection>
      <ListSection>
        <SwitchRow
          label={ADD_PROJECT_COPY.initializeGit}
          onValueChange={setInitializeGit}
          testID="mobile-add-project-git"
          value={initializeGit}
        />
      </ListSection>
      {tooLong || failure !== undefined ? (
        <Text accessibilityLiveRegion="polite" style={styles.failure}>
          {tooLong ? ADD_PROJECT_COPY.nameTooLong(MOBILE_PROJECT_NAME_MAX) : tShared(failure)}
        </Text>
      ) : null}
      <View style={styles.actions}>
        <ToolButton
          busy={busy}
          disabled={!ready}
          label={busy ? ADD_PROJECT_COPY.adding : ADD_PROJECT_COPY.addProject}
          onPress={() => void add()}
          primary
          testID="mobile-add-project-save"
        />
        {trimmed === "" && folder !== undefined ? (
          <Text style={styles.held}>{ADD_PROJECT_COPY.nameMissing}</Text>
        ) : null}
      </View>
    </ScrollView>
  );
}
