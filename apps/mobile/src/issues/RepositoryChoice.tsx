import type { MobileRemoteTransport } from "@octant/client-runtime";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, View } from "react-native";
import { space, typography, useTheme } from "../../design-system";
import { BottomSheet } from "../ui/BottomSheet";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { Text } from "../ui/Text";
import { IssueField } from "./issueControls";
import { searchRepositories, type IssueRepository } from "./issueList";
import { ISSUES_COPY } from "./issuesCopy";

const SEARCH_PAUSE_MS = 300;

const nameOf = (repository: IssueRepository) => `${repository.owner}/${repository.name}`;

/** The computer's recent repositories, and every other its GitHub account reaches by search. */
export function RepositoryChoice(props: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly recents: ReadonlyArray<IssueRepository>;
  readonly selected: IssueRepository | undefined;
  /** Offers the recent repositories together; absent where one has to be named. */
  readonly onAll?: (() => void) | undefined;
  readonly onChoose: (repository: IssueRepository) => void;
}) {
  const { transport, recents, selected } = props;
  const { colors } = useTheme();
  const [query, setQuery] = useState("");
  const [asked, setAsked] = useState("");
  const [found, setFound] = useState<{
    readonly query: string;
    readonly rows: ReadonlyArray<IssueRepository>;
    readonly more: boolean;
    readonly unread?: string;
  }>();
  useEffect(() => {
    const timer = setTimeout(() => setAsked(query.trim()), SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    if (transport === undefined) return;
    const stop = new AbortController();
    void searchRepositories(transport, asked, stop.signal).then((answer) => {
      if (stop.signal.aborted) return;
      setFound(
        answer.status === "read"
          ? { query: asked, ...answer.value }
          : { query: asked, rows: [], more: false, unread: answer.text },
      );
    });
    return () => stop.abort();
  }, [asked, transport]);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        fill: { flex: 1 },
        search: { paddingHorizontal: space.md, paddingBottom: space.sm },
        content: { paddingTop: space.xs, paddingBottom: space.xl },
        note: {
          paddingHorizontal: space.lg,
          paddingVertical: space.md,
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
          textAlign: "center",
        },
      }),
    [colors],
  );
  const term = query.trim().toLowerCase();
  const near = recents.filter((repository) => nameOf(repository).toLowerCase().includes(term));
  const named = new Set(near.map((repository) => nameOf(repository).toLowerCase()));
  const others = (found?.rows ?? []).filter(
    (repository) => !named.has(nameOf(repository).toLowerCase()),
  );
  const searching =
    transport !== undefined && (found === undefined || found.query !== query.trim());
  const row = (repository: IssueRepository, last: boolean) => (
    <ListRow
      accessory={
        selected !== undefined &&
        nameOf(selected).toLowerCase() === nameOf(repository).toLowerCase()
          ? "check"
          : "none"
      }
      key={nameOf(repository)}
      label={nameOf(repository)}
      last={last}
      onPress={() => props.onChoose(repository)}
      testID={`mobile-issue-repository-${nameOf(repository)}`}
    />
  );
  return (
    <>
      <View style={styles.search}>
        <IssueField
          autoCapitalize="none"
          autoCorrect={false}
          label={ISSUES_COPY.searchRepositories}
          onChangeText={setQuery}
          testID="mobile-issue-repository-search"
          value={query}
        />
      </View>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        style={styles.fill}
      >
        {props.onAll === undefined || term !== "" ? null : (
          <ListSection>
            <ListRow
              accessory={selected === undefined ? "check" : "none"}
              label={ISSUES_COPY.allRepositories}
              last
              onPress={props.onAll}
              testID="mobile-issue-repository-all"
            />
          </ListSection>
        )}
        {near.length === 0 ? null : (
          <ListSection title={ISSUES_COPY.recentRepositories}>
            {near.map((repository, index) => row(repository, index === near.length - 1))}
          </ListSection>
        )}
        {others.length === 0 ? null : (
          <ListSection
            footer={found?.more === true ? ISSUES_COPY.moreRepositories : undefined}
            title={ISSUES_COPY.repositories}
          >
            {others.map((repository, index) => row(repository, index === others.length - 1))}
          </ListSection>
        )}
        {searching ? (
          <ActivityIndicator color={colors.accent} />
        ) : found?.unread !== undefined ? (
          <Text style={styles.note}>{found.unread}</Text>
        ) : near.length + others.length === 0 ? (
          <Text style={styles.note}>{ISSUES_COPY.noRepositories}</Text>
        ) : null}
      </ScrollView>
    </>
  );
}

export function RepositorySheet(
  props: Parameters<typeof RepositoryChoice>[0] & {
    readonly visible: boolean;
    readonly onClose: () => void;
  },
) {
  const { visible, onClose, ...choice } = props;
  return (
    <BottomSheet
      onClose={onClose}
      size="full"
      testID="mobile-issue-repository-sheet"
      title={ISSUES_COPY.chooseRepository}
      visible={visible}
    >
      <RepositoryChoice {...choice} />
    </BottomSheet>
  );
}
