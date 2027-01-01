import {
  listMobilePullRequests,
  listMobileThreadMentionFiles,
  readMobileUntracedThreads,
  type MobileMentionFileScope,
  type MobilePullRequestList,
  type MobileUntracedThreadsRead,
} from "@octant/client-runtime";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { radii, space, typography, useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { BottomSheet } from "./BottomSheet";
import {
  visiblePulls,
  recentPrompts,
  reusableText,
  threadReferences,
  type ComposerInserts,
} from "./composerInserts";
import { fieldPaint } from "./fieldPaint";
import { FileMark } from "./FileMark";
import { Icon } from "./Icon";
import { ListSection, ListRow, ListNote } from "./NativeChrome";
import { IconButton, type MobileIconName } from "./IconButton";
import { Text, TextInput } from "./Text";
import { ToolButton } from "./ToolButton";
import { t, tShared, withinSentence } from "../language/translate";

type Page = "Insert" | "File" | "Thread" | "Pull request" | "Snippet";
const PAGE_TITLES: Readonly<Record<Page, string>> = {
  Insert: t("Insert"),
  File: t("File"),
  Thread: t("Thread"),
  "Pull request": t("Pull request"),
  Snippet: t("Snippet"),
};
interface Reference {
  readonly label: string;
  readonly text: string;
  readonly path?: string;
}

interface InsertProps {
  readonly source: ComposerInserts;
  readonly fileScope: MobileMentionFileScope | undefined;
  readonly onChoose: (text: string, path?: string) => void;
}

function useReferences(
  page: Page,
  query: string,
  { source, fileScope }: InsertProps,
  untraced: ReadonlySet<string> | undefined,
) {
  const { transport, thread, rows } = source;
  const [files, setFiles] = useState<ReadonlyArray<Reference>>();
  const [pullList, setPullList] = useState<Extract<MobilePullRequestList, { status: "ready" }>>();
  const { restricted } = source;
  const noLinks =
    restricted &&
    !rows.some((row) => row.hostId === transport.hostId && row.pullRequests !== undefined);
  const [error, setError] = useState<string>();
  useEffect(() => {
    setFiles(undefined);
    if (page !== "File" || !fileScope || !untraced) return;
    const controller = new AbortController();
    const { signal } = controller;
    setError(undefined);
    const timer = setTimeout(() => {
      void listMobileThreadMentionFiles({ transport, scope: fileScope, query, signal }).then(
        (result) => {
          if (signal.aborted) return;
          if (result.status !== "ready") return setError(result.message);
          setFiles(
            result.files.map(({ path }) => ({
              label: formatScreenshotSafeLabel(path),
              text: `@${path}`,
              path,
            })),
          );
        },
      );
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [page, transport, fileScope, query, untraced]);
  useEffect(() => {
    setPullList(undefined);
    if (page !== "Pull request" || !untraced || noLinks) return;
    const controller = new AbortController();
    setError(undefined);
    void listMobilePullRequests(transport, { signal: controller.signal }).then((list) => {
      if (controller.signal.aborted) return;
      if (list.status !== "ready") return setError(list.message);
      setPullList(list);
    });
    return () => controller.abort();
  }, [page, transport, untraced, noLinks]);
  const pulls = useMemo(() => {
    if (noLinks) return [];
    if (!pullList || pullList.hostId !== transport.hostId || !untraced) return undefined;
    const list = pullList;
    const allowed = visiblePulls(rows, transport.hostId, untraced, restricted ?? false);
    const hosts = new Map(
      list.projects.flatMap((project) =>
        project.kind === "connected" && project.host
          ? [[project.projectId, project.host] as const]
          : [],
      ),
    );
    const choices = new Map<string, Reference>();
    for (const row of list.rows) {
      if (!allowed(row)) continue;
      const repo = `${row.repositoryOwner}/${row.repositoryName}`;
      const host = hosts.get(row.projectId) ?? "github.com";
      const text = `https://${host}/${repo}/pull/${row.number}`;
      const name = host === "github.com" ? repo : `${host}/${repo}`;
      choices.set(text, {
        label: `${name}#${row.number} · ${formatScreenshotSafeLabel(row.title)}`,
        text,
      });
    }
    return [...choices.values()];
  }, [noLinks, pullList, restricted, rows, transport.hostId, untraced]);
  const threads = useMemo(
    () =>
      page === "Thread" && untraced
        ? threadReferences(rows, transport.hostId, thread?.id, untraced)
        : [],
    [page, rows, transport.hostId, thread?.id, untraced],
  );
  if (page === "File") return { items: files, error };
  if (page !== "Thread" && page !== "Pull request") return { items: undefined };
  const needle = query.trim().toLowerCase();
  const choices = page === "Thread" ? threads : pulls;
  return {
    items: choices?.filter((item) => item.label.toLowerCase().includes(needle)),
    error: page === "Thread" ? undefined : error,
  };
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.md, paddingBottom: space.xl, gap: space.xs },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 44 },
  fill: { flex: 1 },
  actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.md },
  field: { ...typography.body, minHeight: 44, padding: space.sm },
  editor: { minHeight: 108, maxHeight: 210, textAlignVertical: "top" },
  groups: { paddingBottom: space.xl },
  snippet: { flexDirection: "row", alignItems: "center", paddingRight: space.xs },
});

export function ComposerInsertSheet(
  props: InsertProps & {
    readonly visible: boolean;
    readonly onClose: () => void;
    readonly onGone: () => void;
  },
) {
  const { colors } = useTheme("sheet");
  const { source, visible, onChoose } = props;
  const { demo, transport, thread, snippets } = source;
  const [page, setPage] = useState<Page>("Insert");
  const [query, setQuery] = useState("");
  const [original, setOriginal] = useState<string>();
  const [privacy, setPrivacy] = useState<MobileUntracedThreadsRead>();
  const [saving, setSaving] = useState(false);
  const active = useRef<AbortController | undefined>(undefined);
  const readPrivacy = useCallback(
    () =>
      demo
        ? Promise.resolve<MobileUntracedThreadsRead>({ status: "read", threads: new Set() })
        : readMobileUntracedThreads(transport),
    [demo, transport],
  );
  useEffect(() => {
    if (!visible) {
      setPrivacy(undefined);
      setPage("Insert");
      setQuery("");
      setOriginal(undefined);
      setSaving(false);
      return;
    }
    const request = new AbortController();
    active.current = request;
    void readPrivacy().then((answer) => {
      if (!request.signal.aborted) setPrivacy(answer);
    });
    return () => request.abort();
  }, [visible, readPrivacy]);
  const privateThread = privacy?.status === "read" && thread && privacy.threads.has(thread.id);
  const untraced =
    visible && privacy?.status === "read" && !privateThread ? privacy.threads : undefined;
  const prompts = useMemo(
    () => (untraced ? recentPrompts(thread?.page) : []),
    [thread?.page, untraced],
  );
  const references = useReferences(page, query, props, untraced);
  const show = (next: Page, text?: string) => {
    setPage(next);
    setOriginal(text);
    setQuery(text ?? "");
  };
  const change = async (next: string | undefined) => {
    const request = active.current;
    if (!request || saving) return;
    setSaving(true);
    const answer = await readPrivacy();
    if (request.signal.aborted) return;
    setSaving(false);
    setPrivacy(answer);
    if (answer.status !== "read" || (thread && answer.threads.has(thread.id))) return;
    source.changeSnippet(original, next);
    show("Insert");
  };
  const label = { ...typography.detail, color: colors.textPrimary };
  const hint = { ...typography.caption, color: colors.textSecondary };
  const button = (
    title: string,
    icon: MobileIconName,
    action: () => void,
    testID: string,
    disabled = false,
  ) => (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={action}
      style={styles.row}
      testID={testID}
    >
      <Icon name={icon} size={17} color={disabled ? colors.textTertiary : colors.textSecondary} />
      <Text style={disabled ? hint : label}>{title}</Text>
    </Pressable>
  );
  const choice = (title: string, action: () => void, testID: string) => (
    <Pressable
      accessibilityRole="button"
      onPress={action}
      style={[styles.row, styles.fill]}
      testID={testID}
    >
      <Text numberOfLines={2} style={[label, styles.fill]}>
        {title}
      </Text>
    </Pressable>
  );
  const editing = page === "Snippet";
  const valid = editing && reusableText(query);
  const searching = page !== "Insert" && !editing;
  const input = (
    <TextInput
      autoCapitalize="none"
      autoCorrect={false}
      accessibilityLabel={
        editing ? t("Snippet text") : t`Search ${withinSentence(PAGE_TITLES[page])}`
      }
      placeholder={editing ? t("Snippet text") : t("Search")}
      placeholderTextColor={colors.textTertiary}
      multiline={editing}
      editable={!saving}
      value={query}
      onChangeText={setQuery}
      style={[
        styles.field,
        fieldPaint(colors),
        { color: colors.textPrimary },
        editing && styles.editor,
      ]}
      testID="mobile-insert-text"
    />
  );
  const back = button(
    t("Back"),
    "chevron-back",
    () => show("Insert"),
    "mobile-insert-back",
    saving,
  );
  return (
    <BottomSheet
      visible={visible}
      title={PAGE_TITLES[page]}
      onClose={props.onClose}
      onGone={props.onGone}
      testID="mobile-insert-sheet"
    >
      {searching && untraced ? (
        <View style={[styles.content, styles.fill]}>
          {back}
          {input}
          <FlatList<Reference>
            keyboardShouldPersistTaps="handled"
            data={references.items}
            keyExtractor={(item) => item.text}
            renderItem={({ item, index }) => (
              <View style={styles.row}>
                {item.path === undefined ? null : <FileMark path={item.path} size={17} />}
                {choice(
                  item.label,
                  () => onChoose(item.text, item.path),
                  `mobile-insert-result-${index}`,
                )}
              </View>
            )}
            ListEmptyComponent={
              <Text style={hint}>
                {tShared(references.error) ?? (references.items ? t("No matches") : t("Loading…"))}
              </Text>
            }
          />
        </View>
      ) : (
        <ScrollView
          key={page}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={page === "Insert" && untraced ? styles.groups : styles.content}
        >
          {!untraced ? (
            <Text style={hint}>
              {!privacy
                ? t("Checking privacy…")
                : privateThread
                  ? t("Insert is unavailable in a Leave no trace thread.")
                  : t("Couldn’t check Leave no trace on this computer.")}
            </Text>
          ) : page === "Insert" ? (
            <>
              <ListSection title={t("References")}>
                {props.fileScope ? (
                  <ListRow
                    label={t("File")}
                    icon="document-outline"
                    accessory="chevron"
                    onPress={() => show("File")}
                    testID="mobile-insert-file"
                  />
                ) : null}
                <ListRow
                  label={t("Thread")}
                  icon="chatbubble-outline"
                  accessory="chevron"
                  onPress={() => show("Thread")}
                  testID="mobile-insert-thread"
                />
                <ListRow
                  label={t("Pull request")}
                  icon="git-pull-request-outline"
                  accessory="chevron"
                  onPress={() => show("Pull request")}
                  testID="mobile-insert-pr"
                  last
                />
              </ListSection>
              <ListSection
                title={t("Snippets")}
                action={
                  snippets
                    ? {
                        label: t("Add"),
                        onPress: () => show("Snippet"),
                        testID: "mobile-insert-add",
                      }
                    : undefined
                }
              >
                {!snippets ? (
                  <ListNote text={t("Snippet storage is unavailable.")} last />
                ) : snippets.length === 0 ? (
                  <ListNote text={t("Save text you use often with Add.")} last />
                ) : (
                  snippets.map((text, index) => (
                    <View key={index} style={styles.snippet}>
                      <View style={styles.fill}>
                        <ListRow
                          label={formatScreenshotSafeLabel(text)}
                          onPress={() => onChoose(text)}
                          testID={`mobile-insert-snippet-${index}`}
                          last={index === snippets.length - 1}
                        />
                      </View>
                      <IconButton
                        accessibilityLabel={t`Edit snippet ${formatScreenshotSafeLabel(text)}`}
                        name="create-outline"
                        size={48}
                        variant="ghost"
                        onPress={() => show("Snippet", text)}
                        testID={`mobile-insert-edit-${index}`}
                      />
                    </View>
                  ))
                )}
              </ListSection>
              {prompts.length ? (
                <ListSection title={t("Recent prompts")}>
                  {prompts.map((text, index) => (
                    <ListRow
                      key={index}
                      label={formatScreenshotSafeLabel(text)}
                      onPress={() => onChoose(text)}
                      testID={`mobile-insert-recent-${index}`}
                      last={index === prompts.length - 1}
                    />
                  ))}
                </ListSection>
              ) : null}
            </>
          ) : (
            <>
              <View style={styles.actions}>
                {back}
                <ToolButton
                  label={t("Save")}
                  primary
                  onPress={() => void change(query.trim())}
                  testID="mobile-snippet-save"
                  disabled={!valid || saving}
                />
                {original &&
                  button(
                    t("Remove"),
                    "remove",
                    () => void change(undefined),
                    "mobile-snippet-remove",
                    saving,
                  )}
              </View>
              {input}
              <Text style={hint}>
                {!valid && query.trim()
                  ? t("Remove sensitive text before saving.")
                  : demo
                    ? t("Demo snippets last only for this session.")
                    : t("Saved on this phone for this computer.")}
              </Text>
            </>
          )}
        </ScrollView>
      )}
    </BottomSheet>
  );
}
