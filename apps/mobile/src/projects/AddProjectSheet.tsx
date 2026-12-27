import { useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, View } from "react-native";
import {
  addMobileProject,
  MOBILE_PROJECT_NAME_MAX,
  type MobileProjectDraft,
} from "@octant/client-runtime/mobile-project-client";
import { radii, space, typography, useTheme } from "../../design-system";
import { HostFolderBrowser, type ChosenHostFolder } from "../hosts/HostFolderBrowser";
import { useMobileThreadActions } from "../inbox/MobileThreadsContext";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { BottomSheet } from "../ui/BottomSheet";
import { ChoicePill } from "../ui/ChoicePill";
import { hapticFailure, hapticSuccess } from "../ui/haptics";
import { Icon } from "../ui/Icon";
import { ListSection } from "../ui/NativeChrome";
import { SegmentedControl } from "../ui/SegmentedControl";
import { SwitchRow } from "../ui/SwitchRow";
import { Text, TextInput } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { ADD_PROJECT_COPY, FOLDER_BROWSER_COPY } from "./addProjectCopy";
import type { ProjectComputer } from "./useProjectComputers";
import { tShared } from "../language/translate";

type ProjectKind = MobileProjectDraft["kind"];

const KINDS: ReadonlyArray<{ readonly id: ProjectKind; readonly label: string }> = [
  { id: "code", label: ADD_PROJECT_COPY.kinds.code },
  { id: "work", label: ADD_PROJECT_COPY.kinds.work },
  { id: "chat", label: ADD_PROJECT_COPY.kinds.chat },
];

/** A Project the phone can open: one whose threads it lists and starts. */
export interface OpenableProject {
  readonly hostId: string;
  readonly projectId: string;
  readonly mode: "code" | "work";
}

/** What there is to say once the computer answered, where opening the Project does not say it. */
interface Outcome {
  readonly text: string;
  readonly open?: OpenableProject | undefined;
}

/**
 * Adds a Project on a paired computer: Code or Work from a folder there, or
 * Chat from a name. One sheet with one page at a time, since the system shows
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
  const computer =
    props.computers.find((entry) => entry.hostId === (hostId ?? props.startsOn)) ??
    props.computers[0];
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
      {props.visible && computer !== undefined ? (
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
  const [kind, setKind] = useState<ProjectKind>("code");
  const [name, setName] = useState("");
  // The folder names the Project until the person does.
  const [named, setNamed] = useState(false);
  const [folder, setFolder] = useState<ChosenHostFolder>();
  const [initializeGit, setInitializeGit] = useState(true);
  const [failure, setFailure] = useState<string>();
  const [outcome, setOutcome] = useState<Outcome>();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      onBusy(false);
    };
  }, [onBusy]);

  // A receipt is the computer's word for one folder and one kind of Project.
  const forgetFolder = () => {
    setFolder(undefined);
    if (!named) setName("");
  };
  const trimmed = name.trim();
  const tooLong = trimmed.length > MOBILE_PROJECT_NAME_MAX;
  const ready = trimmed !== "" && !tooLong && (kind === "chat" || folder !== undefined);

  const add = async () => {
    if (!ready || busy) return;
    const draft: MobileProjectDraft | undefined =
      kind === "chat"
        ? { kind, name: trimmed }
        : folder === undefined
          ? undefined
          : kind === "work"
            ? { kind, name: trimmed, receiptId: folder.receiptId }
            : { kind, name: trimmed, receiptId: folder.receiptId, initializeGit };
    if (draft === undefined) return;
    onBusy(true);
    setFailure(undefined);
    const answer = await addMobileProject(computer.transport, draft);
    if (answer.status === "created" || answer.status === "already-added") void refresh();
    if (!alive.current) return;
    onBusy(false);
    if (answer.status === "created" || answer.status === "already-added") {
      hapticSuccess();
      const project = formatScreenshotSafeLabel(answer.name);
      if (kind === "chat") {
        setOutcome({ text: ADD_PROJECT_COPY.chatAdded(project, computer.label) });
        return;
      }
      const open = { hostId: computer.hostId, projectId: answer.projectId, mode: kind };
      if (answer.status === "already-added") {
        setOutcome({
          text: ADD_PROJECT_COPY.alreadyAdded(
            formatScreenshotSafeLabel(folder?.displayName ?? ADD_PROJECT_COPY.folder),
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
        : kind === "chat"
          ? answer.message
          : ADD_PROJECT_COPY.chooseAgain(answer.message),
    );
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        content: { paddingBottom: space.xl, gap: space.sm },
        choices: { paddingHorizontal: space.md, gap: space.md, paddingBottom: space.xs },
        computer: { alignSelf: "flex-start" },
        about: {
          ...typography.detail,
          color: colors.textSecondary,
          paddingHorizontal: space.md,
          paddingBottom: space.sm,
        },
        input: {
          minHeight: 52,
          paddingHorizontal: space.md,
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
        {open === undefined ? null : (
          <ToolButton
            label={ADD_PROJECT_COPY.openProject}
            onPress={() => {
              props.onClose();
              props.onOpen(open);
            }}
            primary
            testID="mobile-add-project-open"
          />
        )}
        <ToolButton
          label={ADD_PROJECT_COPY.done}
          onPress={props.onClose}
          testID="mobile-add-project-close"
        />
      </View>
    );
  }

  if (props.page === "folder" && kind !== "chat") {
    return (
      <HostFolderBrowser
        hint={FOLDER_BROWSER_COPY.projectHint}
        mode={kind}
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
      <View pointerEvents={busy ? "none" : "auto"} style={styles.choices}>
        <SegmentedControl
          onSelect={(next) => {
            if (next === kind) return;
            setKind(next);
            setFailure(undefined);
            forgetFolder();
          }}
          optionTestID={(id) => `mobile-add-project-kind-${id}`}
          options={KINDS}
          selected={kind}
        />
        {props.computers.length > 1 ? (
          <View style={styles.computer}>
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
        ) : null}
      </View>
      <Text style={styles.about}>
        {kind === "chat"
          ? ADD_PROJECT_COPY.aboutChat
          : kind === "work"
            ? ADD_PROJECT_COPY.aboutFolder
            : ADD_PROJECT_COPY.aboutGeneral}
      </Text>
      {kind === "chat" ? null : (
        <ListSection title={ADD_PROJECT_COPY.folder}>
          <Pressable
            accessibilityLabel={
              folder === undefined
                ? ADD_PROJECT_COPY.chooseFolder
                : `${ADD_PROJECT_COPY.folder}, ${folder.displayName}, ${ADD_PROJECT_COPY.changeFolder}`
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
              {folder?.displayName ?? ADD_PROJECT_COPY.chooseFolder}
            </Text>
            {folder === undefined ? (
              <Icon color={colors.textTertiary} name="chevron-forward" size={17} />
            ) : (
              <Text style={styles.change}>{ADD_PROJECT_COPY.changeFolder}</Text>
            )}
          </Pressable>
        </ListSection>
      )}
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
      {kind === "code" ? (
        <ListSection>
          <SwitchRow
            label={ADD_PROJECT_COPY.initializeGit}
            onValueChange={setInitializeGit}
            testID="mobile-add-project-git"
            value={initializeGit}
          />
        </ListSection>
      ) : null}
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
        {trimmed === "" && (kind === "chat" || folder !== undefined) ? (
          <Text style={styles.held}>{ADD_PROJECT_COPY.nameMissing}</Text>
        ) : null}
      </View>
    </ScrollView>
  );
}
