import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import {
  browseMobileFolders,
  selectMobileFolder,
} from "@octant/client-runtime/mobile-github-clone-client";
import { LOCAL_HOST_ID } from "@octant/contracts";
import type {
  FolderBrowseMode,
  FolderBrowseResult,
  FolderCandidate,
  FolderCandidateId,
} from "@octant/contracts/folder-browse";
import { radii, space, typography, useTheme } from "../../design-system";
import { FOLDER_BROWSER_COPY } from "../projects/addProjectCopy";
import { BottomSheet } from "../ui/BottomSheet";
import { Icon } from "../ui/Icon";
import { ListSection } from "../ui/NativeChrome";
import { Text, TextInput } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { tShared } from "../language/translate";

/** A folder the person chose, as the receipt the computer gave for it. */
export interface ChosenHostFolder {
  readonly receiptId: string;
  readonly displayName: string;
  /** Two of the computer's own breadcrumb labels, never an absolute path. */
  readonly trail?: string;
}

const SEARCH_PAUSE_MS = 300;

interface FolderRequest {
  readonly parent?: FolderCandidate | undefined;
  readonly parentId?: FolderCandidateId | undefined;
  readonly search: string;
}

/**
 * The folders of a paired computer, one level at a time. The computer names
 * them and keeps their paths: the phone holds an id for each and, for the one
 * chosen, a receipt that is good once.
 */
export function HostFolderBrowser(props: {
  readonly transport: MobileRemoteTransport;
  readonly mode: FolderBrowseMode;
  /** What Select does with the folder, under the list. */
  readonly hint: string;
  readonly onSelected: (folder: ChosenHostFolder) => void;
  readonly onSelecting?: ((selecting: boolean) => void) | undefined;
}) {
  const { colors } = useTheme();
  const { mode, onSelecting, transport } = props;
  const [loading, setLoading] = useState(true);
  const [selecting, setSelecting] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<FolderBrowseResult>();
  const [shown, setShown] = useState<FolderRequest>({ search: "" });
  const [search, setSearch] = useState("");
  const asked = useRef<FolderRequest>({ search: "" });
  const generation = useRef(0);
  const pause = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = useCallback(
    async (request: FolderRequest) => {
      const current = ++generation.current;
      asked.current = request;
      setLoading(true);
      setError(undefined);
      const parentCandidateId = request.parent?.candidateId ?? request.parentId;
      const outcome = await browseMobileFolders(transport, {
        hostId: LOCAL_HOST_ID,
        mode,
        ...(parentCandidateId === undefined ? {} : { parentCandidateId }),
        ...(request.search === "" ? {} : { search: request.search }),
      });
      if (current !== generation.current) return;
      setLoading(false);
      if (outcome.status !== "ready") {
        setError(outcome.message);
        return;
      }
      setShown(request);
      setResult(outcome.value);
    },
    [mode, transport],
  );

  useEffect(() => {
    void load({ search: "" });
    return () => {
      generation.current += 1;
      clearTimeout(pause.current);
    };
  }, [load]);

  const open = (request: FolderRequest) => {
    clearTimeout(pause.current);
    setSearch("");
    void load(request);
  };
  const searchFor = (words: string) => {
    setSearch(words);
    clearTimeout(pause.current);
    pause.current = setTimeout(
      () => void load({ ...asked.current, search: words.trim() }),
      SEARCH_PAUSE_MS,
    );
  };

  const choose = async (candidate: FolderCandidate) => {
    if (!candidate.isSelectable || selecting) return;
    // A list still on its way would replace the one chosen from.
    clearTimeout(pause.current);
    const current = ++generation.current;
    setLoading(false);
    setSelecting(true);
    onSelecting?.(true);
    setError(undefined);
    const outcome = await selectMobileFolder(transport, {
      hostId: LOCAL_HOST_ID,
      mode,
      candidateId: candidate.candidateId,
    });
    if (current !== generation.current) return;
    setSelecting(false);
    onSelecting?.(false);
    if (outcome.status !== "ready") {
      setError(outcome.message);
      return;
    }
    const parentLabel = result?.breadcrumbs
      .slice(1)
      .at(candidate === shown.parent ? -2 : -1)?.label;
    props.onSelected({
      receiptId: outcome.value.receiptId,
      displayName: outcome.value.displayName,
      ...(parentLabel ? { trail: `${parentLabel} / ${outcome.value.displayName}` } : {}),
    });
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        content: { paddingBottom: space.xl },
        search: {
          minHeight: 44,
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          marginHorizontal: space.md,
          marginBottom: space.sm,
          paddingLeft: space.md,
          borderRadius: radii.md,
          backgroundColor: colors.control,
        },
        searchInput: {
          flex: 1,
          minHeight: 44,
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
        },
        clear: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
        crumbs: {
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: space.sm,
          paddingBottom: space.xs,
        },
        crumb: { minHeight: 44, justifyContent: "center", paddingHorizontal: space.sm },
        crumbLabel: { fontSize: typography.detail.fontSize },
        failure: {
          alignItems: "flex-start",
          gap: space.xs,
          paddingHorizontal: space.md,
          paddingBottom: space.sm,
        },
        failureText: { color: colors.danger, fontSize: typography.detail.fontSize },
        waiting: { alignItems: "center", padding: space.lg },
        nothing: { color: colors.textSecondary, fontSize: typography.detail.fontSize },
        row: {
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: space.md,
          paddingRight: space.sm,
          minHeight: 52,
          borderBottomColor: colors.hairline,
          gap: space.sm,
        },
        folder: {
          flex: 1,
          minHeight: 52,
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          paddingVertical: space.xs,
        },
        folderBody: { flex: 1 },
        folderName: { color: colors.textPrimary, fontSize: typography.rowLabel.fontSize },
        folderNote: { color: colors.textSecondary, fontSize: typography.caption.fontSize },
        thisFolder: { paddingHorizontal: space.md, paddingBottom: space.md },
      }),
    [colors],
  );

  const parent = shown.parent;
  const waiting = loading || selecting;
  return (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.search}>
        <Icon color={colors.textTertiary} name="search" size={18} />
        <TextInput
          accessibilityLabel={FOLDER_BROWSER_COPY.search}
          autoCapitalize="none"
          autoCorrect={false}
          editable={!selecting}
          maxLength={256}
          onChangeText={searchFor}
          placeholder={FOLDER_BROWSER_COPY.searchPlaceholder}
          placeholderTextColor={colors.textTertiary}
          returnKeyType="search"
          style={styles.searchInput}
          testID="mobile-folder-search"
          value={search}
        />
        {search === "" ? null : (
          <Pressable
            accessibilityLabel={FOLDER_BROWSER_COPY.clearSearch}
            accessibilityRole="button"
            onPress={() => {
              setSearch("");
              clearTimeout(pause.current);
              void load({ ...asked.current, search: "" });
            }}
            style={styles.clear}
          >
            <Icon color={colors.textTertiary} name="close" size={18} />
          </Pressable>
        )}
      </View>

      {result !== undefined && result.breadcrumbs.length > 0 ? (
        <ScrollView
          contentContainerStyle={styles.crumbs}
          horizontal
          keyboardShouldPersistTaps="handled"
          showsHorizontalScrollIndicator={false}
        >
          {result.breadcrumbs.map((crumb, index) => {
            const { candidateId } = crumb;
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: candidateId === undefined || waiting }}
                disabled={candidateId === undefined || waiting}
                key={`${candidateId ?? "current"}-${String(index)}`}
                onPress={() => {
                  if (candidateId !== undefined) open({ parentId: candidateId, search: "" });
                }}
                style={styles.crumb}
              >
                <Text
                  style={[
                    styles.crumbLabel,
                    {
                      color: candidateId === undefined ? colors.textPrimary : colors.accent,
                      fontWeight: candidateId === undefined ? "600" : "500",
                    },
                  ]}
                >
                  {index === 0 ? crumb.label : `› ${crumb.label}`}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {error === undefined ? null : (
        <View accessibilityLiveRegion="polite" style={styles.failure}>
          <Text style={styles.failureText}>{tShared(error)}</Text>
          <ToolButton
            disabled={waiting}
            label={FOLDER_BROWSER_COPY.retry}
            onPress={() => void load(asked.current)}
            testID="mobile-folder-retry"
          />
        </View>
      )}

      {parent !== undefined && parent.isSelectable && !loading ? (
        <View style={styles.thisFolder}>
          <ToolButton
            busy={selecting}
            label={FOLDER_BROWSER_COPY.selectThis}
            onPress={() => void choose(parent)}
            primary
            testID="mobile-folder-select-this"
          />
        </View>
      ) : null}

      {loading ? (
        <View style={styles.waiting}>
          <ActivityIndicator
            accessibilityLabel={FOLDER_BROWSER_COPY.loading}
            color={colors.accent}
          />
        </View>
      ) : result === undefined ? null : result.candidates.length === 0 ? (
        <View style={styles.waiting}>
          <Text style={styles.nothing}>
            {shown.search === ""
              ? FOLDER_BROWSER_COPY.nothingHere
              : FOLDER_BROWSER_COPY.nothingFound}
          </Text>
        </View>
      ) : (
        <ListSection
          footer={result.hasMore ? `${FOLDER_BROWSER_COPY.more} ${props.hint}` : props.hint}
        >
          {result.candidates.map((candidate, index) => {
            const note = candidate.isSelectable
              ? mode === THREAD_ROUTE.checkout && !candidate.isGitRepository
                ? FOLDER_BROWSER_COPY.notGit
                : undefined
              : candidate.unselectableReason;
            return (
              <View
                key={candidate.candidateId}
                style={[
                  styles.row,
                  {
                    borderBottomWidth:
                      index === result.candidates.length - 1 ? 0 : StyleSheet.hairlineWidth,
                  },
                ]}
              >
                <Pressable
                  accessibilityHint={tShared(note)}
                  accessibilityLabel={FOLDER_BROWSER_COPY.open(candidate.displayName)}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: waiting }}
                  disabled={waiting}
                  onPress={() => open({ parent: candidate, search: "" })}
                  style={styles.folder}
                  testID={`mobile-folder-open-${candidate.candidateId}`}
                >
                  <Icon
                    color={colors.textSecondary}
                    name={candidate.isGitRepository ? "git-branch-outline" : "folder-outline"}
                    size={18}
                  />
                  <View style={styles.folderBody}>
                    <Text numberOfLines={1} style={styles.folderName}>
                      {candidate.displayName}
                    </Text>
                    {note === undefined ? null : (
                      <Text style={styles.folderNote}>{tShared(note)}</Text>
                    )}
                  </View>
                </Pressable>
                {candidate.isSelectable ? (
                  <ToolButton
                    accessibilityLabel={FOLDER_BROWSER_COPY.selectNamed(candidate.displayName)}
                    disabled={selecting}
                    label={FOLDER_BROWSER_COPY.select}
                    onPress={() => void choose(candidate)}
                    testID={`mobile-folder-select-${candidate.candidateId}`}
                  />
                ) : null}
              </View>
            );
          })}
        </ListSection>
      )}
    </ScrollView>
  );
}

/** The browser in a sheet of its own, over a page that needs one folder. */
export function HostFolderBrowserSheet(props: {
  readonly visible: boolean;
  readonly hostLabel: string;
  readonly transport: MobileRemoteTransport;
  readonly mode: FolderBrowseMode;
  readonly hint: string;
  readonly testID: string;
  readonly onSelected: (folder: ChosenHostFolder) => void;
  readonly onClose: () => void;
}) {
  const [selecting, setSelecting] = useState(false);
  return (
    <BottomSheet
      dismissible={!selecting}
      onClose={props.onClose}
      size="full"
      testID={props.testID}
      title={FOLDER_BROWSER_COPY.title(props.hostLabel)}
      visible={props.visible}
    >
      {props.visible ? (
        <HostFolderBrowser
          hint={props.hint}
          mode={props.mode}
          onSelected={props.onSelected}
          onSelecting={setSelecting}
          transport={props.transport}
        />
      ) : null}
    </BottomSheet>
  );
}
