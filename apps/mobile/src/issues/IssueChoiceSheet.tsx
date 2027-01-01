import { useEffect, useMemo, useState } from "react";
import { Keyboard, ScrollView, StyleSheet, View } from "react-native";
import { MAX_ISSUE_ACTION_CHANGES } from "@octant/contracts/issue-actions";
import { space, typography, useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { BottomSheet } from "../ui/BottomSheet";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { Text } from "../ui/Text";
import { IssueButton, IssueField } from "./issueControls";
import { choiceChanges } from "./issuePresentation";
import { ISSUES_COPY } from "./issuesCopy";

/** From this many choices on, a field narrows them. */
const SEARCH_FROM = 9;

export interface IssueChoice {
  readonly id: string;
  readonly label: string;
}

/**
 * The labels or people of an issue, to tick and save together, so one change
 * is one answer to the tracker and not one per tap.
 */
export function IssueChoiceSheet(props: {
  readonly visible: boolean;
  readonly title: string;
  readonly searchLabel: string;
  readonly none: string;
  readonly choices: ReadonlyArray<IssueChoice>;
  /** Which are on the issue now. */
  readonly chosen: ReadonlyArray<string>;
  readonly onSave: (changes: {
    readonly add: ReadonlyArray<string>;
    readonly remove: ReadonlyArray<string>;
  }) => void;
  readonly onClose: () => void;
  readonly testID: string;
}) {
  const { visible, chosen } = props;
  const { colors } = useTheme("sheet");
  const [query, setQuery] = useState("");
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(chosen));
  // The sheet opens on what the issue has; a read landing while it is open
  // does not undo what the person ticked.
  useEffect(() => {
    if (!visible) return;
    setQuery("");
    setTicked(new Set(chosen));
  }, [visible]);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        fill: { flex: 1 },
        search: { paddingHorizontal: space.md, paddingBottom: space.sm },
        content: { paddingTop: space.xs, paddingBottom: space.md },
        empty: {
          paddingHorizontal: space.lg,
          paddingVertical: space.lg,
          color: colors.textSecondary,
          fontSize: typography.body.fontSize,
          textAlign: "center",
        },
        foot: {
          gap: space.sm,
          paddingHorizontal: space.md,
          paddingTop: space.sm,
          paddingBottom: space.md,
        },
        note: { color: colors.danger, fontSize: typography.detail.fontSize },
      }),
    [colors],
  );
  // Whoever is on the issue can be taken off, also when the tracker's list left them out.
  const all = useMemo(() => {
    const offered = new Set(props.choices.map((choice) => choice.id));
    return [
      ...props.choices,
      ...chosen.filter((id) => !offered.has(id)).map((id) => ({ id, label: id })),
    ];
  }, [chosen, props.choices]);
  const term = query.trim().toLowerCase();
  const shown = term === "" ? all : all.filter((it) => it.label.toLowerCase().includes(term));
  const changes = choiceChanges(chosen, ticked);
  const tooMany =
    changes.add.length > MAX_ISSUE_ACTION_CHANGES ||
    changes.remove.length > MAX_ISSUE_ACTION_CHANGES;
  const toggle = (id: string) =>
    setTicked((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <BottomSheet
      onClose={props.onClose}
      size="full"
      testID={props.testID}
      title={props.title}
      visible={visible}
    >
      {all.length < SEARCH_FROM ? null : (
        <View style={styles.search}>
          <IssueField
            autoCapitalize="none"
            autoCorrect={false}
            label={props.searchLabel}
            onChangeText={setQuery}
            testID={`${props.testID}-search`}
            value={query}
          />
        </View>
      )}
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        style={styles.fill}
      >
        {shown.length === 0 ? (
          <Text style={styles.empty}>{all.length === 0 ? props.none : ISSUES_COPY.noMatch}</Text>
        ) : (
          <ListSection>
            {shown.map((choice, index) => (
              <ListRow
                accessory={ticked.has(choice.id) ? "check" : "none"}
                key={choice.id}
                label={formatScreenshotSafeLabel(choice.label)}
                last={index === shown.length - 1}
                onPress={() => toggle(choice.id)}
                testID={`${props.testID}-${choice.id}`}
              />
            ))}
          </ListSection>
        )}
      </ScrollView>
      {all.length === 0 ? null : (
        <View style={styles.foot}>
          {tooMany ? (
            <Text accessibilityLiveRegion="polite" style={styles.note}>
              {ISSUES_COPY.tooManyChanges(MAX_ISSUE_ACTION_CHANGES)}
            </Text>
          ) : null}
          <IssueButton
            disabled={tooMany || changes.add.length + changes.remove.length === 0}
            label={ISSUES_COPY.save}
            onPress={() => {
              Keyboard.dismiss();
              props.onSave(changes);
            }}
            primary
            testID={`${props.testID}-save`}
          />
        </View>
      )}
    </BottomSheet>
  );
}
