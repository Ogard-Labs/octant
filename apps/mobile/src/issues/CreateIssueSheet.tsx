import type { MobileRemoteTransport } from "@octant/client-runtime";
import {
  MAX_ISSUE_ACTION_DESCRIPTION_BYTES,
  MAX_ISSUE_ACTION_TITLE_LENGTH,
} from "@octant/contracts/issue-actions";
import { useEffect, useMemo, useState } from "react";
import { Keyboard, StyleSheet, View } from "react-native";
import { space, typography, useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { askFirst } from "../ui/askFirst";
import { BottomSheet } from "../ui/BottomSheet";
import { ChoicePill } from "../ui/ChoicePill";
import { KeyboardScroll } from "../ui/KeyboardScroll";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { Text } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { IssueField } from "./issueControls";
import type { IssueRepository, LinearTeam, LinearWorkspace } from "./issueList";
import { utf8Bytes, type IssueTracker, type MobileIssueRouteParams } from "./issuePresentation";
import { ISSUES_COPY } from "./issuesCopy";
import { RepositoryChoice } from "./RepositoryChoice";
import { useIssueAnswer, type IssueAnswer } from "./useIssueAnswer";

const NO_TEAM = "none";

/** A new issue: where it goes, a title and a description. */
export function CreateIssueSheet(props: {
  readonly visible: boolean;
  readonly transport: MobileRemoteTransport | undefined;
  readonly tracker: IssueTracker;
  readonly recents: ReadonlyArray<IssueRepository>;
  /** What the list shows, which is where a new issue starts out. */
  readonly repository: IssueRepository | undefined;
  readonly workspace: LinearWorkspace | undefined;
  readonly teams: ReadonlyArray<LinearTeam>;
  readonly teamId: string | undefined;
  readonly onClose: () => void;
  readonly onCreated: (issue: MobileIssueRouteParams) => void;
}) {
  const { visible, transport, tracker, workspace, teams } = props;
  const { colors } = useTheme("sheet");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [repository, setRepository] = useState(props.repository);
  const [teamId, setTeamId] = useState(props.teamId);
  const [choosing, setChoosing] = useState(false);
  const { busy, notice, clearNotice, send } = useIssueAnswer(transport);
  useEffect(() => {
    if (!visible) return;
    setTitle("");
    setBody("");
    setRepository(props.repository ?? (props.recents.length === 1 ? props.recents[0] : undefined));
    setTeamId(props.teamId ?? (teams.length === 1 ? teams[0]?.id : undefined));
    setChoosing(false);
    clearNotice();
    // Only opening the sheet starts it over.
  }, [visible]);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        form: { paddingHorizontal: space.md, gap: space.sm + 2, paddingBottom: space.md },
        where: { flexDirection: "row" },
        note: { color: colors.danger, fontSize: typography.detail.fontSize },
      }),
    [colors],
  );
  const words = title.trim();
  const description = body.trim();
  const bodyTooLong = utf8Bytes(description) > MAX_ISSUE_ACTION_DESCRIPTION_BYTES;
  const placed = tracker === "github" ? repository !== undefined : teamId !== undefined;
  const create = async () => {
    Keyboard.dismiss();
    const text = { title: words, ...(description === "" ? {} : { body: description }) };
    const answer: IssueAnswer | undefined =
      tracker === "github"
        ? repository === undefined
          ? undefined
          : ({
              kind: "create",
              forge: "github",
              owner: repository.owner,
              name: repository.name,
              ...text,
            } as IssueAnswer)
        : teamId === undefined
          ? undefined
          : ({
              kind: "create",
              forge: "linear",
              ...(workspace?.accountRef === undefined ? {} : { accountRef: workspace.accountRef }),
              teamId,
              ...text,
            } as IssueAnswer);
    if (answer === undefined || transport === undefined) return;
    const result = await send(answer);
    if (!result.done) return;
    props.onClose();
    const { created } = result;
    if (created?.forge === "github" && repository !== undefined)
      props.onCreated({
        hostId: transport.hostId,
        issue: {
          forge: "github",
          owner: repository.owner,
          name: repository.name,
          number: created.number,
        },
      });
    else if (created?.forge === "linear")
      props.onCreated({
        hostId: transport.hostId,
        issue: {
          forge: "linear",
          issueId: String(created.issueId),
          identifier: created.identifier,
          ...(workspace?.accountRef === undefined ? {} : { accountRef: workspace.accountRef }),
        },
      });
  };
  const written = words !== "" || description !== "";
  return (
    <BottomSheet
      dismissible={!busy}
      onClose={props.onClose}
      {...(written
        ? {
            onCloseRequest: (close: () => void, stay: () => void) =>
              askFirst({
                title: ISSUES_COPY.discardTitle,
                body: ISSUES_COPY.discardBody,
                cancel: ISSUES_COPY.keepWriting,
                confirm: ISSUES_COPY.discard,
                onConfirm: close,
                onCancel: stay,
              }),
          }
        : {})}
      size="full"
      testID="mobile-issue-create-sheet"
      title={choosing ? ISSUES_COPY.chooseRepository : ISSUES_COPY.create}
      visible={visible}
    >
      {choosing ? (
        <RepositoryChoice
          onChoose={(chosen) => {
            setRepository(chosen);
            setChoosing(false);
          }}
          recents={props.recents}
          selected={repository}
          transport={transport}
        />
      ) : (
        <KeyboardScroll>
          {tracker === "github" ? (
            <ListSection>
              <ListRow
                {...(repository === undefined
                  ? {}
                  : { detail: `${repository.owner}/${repository.name}` })}
                label={
                  repository === undefined ? ISSUES_COPY.chooseRepository : ISSUES_COPY.repository
                }
                last
                onPress={busy ? undefined : () => setChoosing(true)}
                testID="mobile-issue-create-repository"
              />
            </ListSection>
          ) : null}
          <View style={styles.form}>
            {tracker === "linear" ? (
              <View style={styles.where}>
                <ChoicePill
                  onSelect={(id) => setTeamId(id === NO_TEAM ? undefined : id)}
                  options={[
                    ...(teamId === undefined
                      ? [{ id: NO_TEAM, label: ISSUES_COPY.chooseTeam }]
                      : []),
                    ...teams.map((team) => ({
                      id: team.id,
                      label: formatScreenshotSafeLabel(team.label),
                    })),
                  ]}
                  selected={teamId ?? NO_TEAM}
                  testID="mobile-issue-create-team"
                  title={ISSUES_COPY.team}
                />
              </View>
            ) : null}
            <IssueField
              editable={!busy}
              label={ISSUES_COPY.title}
              maxLength={MAX_ISSUE_ACTION_TITLE_LENGTH}
              onChangeText={setTitle}
              returnKeyType="next"
              testID="mobile-issue-create-title"
              value={title}
            />
            <IssueField
              editable={!busy}
              label={ISSUES_COPY.body}
              onChangeText={setBody}
              placeholder={ISSUES_COPY.bodyPlaceholder}
              tall
              testID="mobile-issue-create-body"
              value={body}
            />
            {bodyTooLong ? (
              <Text accessibilityLiveRegion="polite" style={styles.note}>
                {ISSUES_COPY.descriptionTooLong}
              </Text>
            ) : null}
            <ToolButton
              busy={busy}
              disabled={!placed || words === "" || bodyTooLong || transport === undefined}
              label={busy ? ISSUES_COPY.sending : ISSUES_COPY.createSend}
              onPress={() => void create()}
              primary
              testID="mobile-issue-create-send"
            />
          </View>
          {notice === undefined ? null : (
            <ListSection>
              <ListNote
                last
                testID="mobile-issue-create-notice"
                text={notice.text}
                {...(notice.tone === "caution" ? { icon: "warning-outline" as const } : {})}
                tone={notice.tone === "failed" ? colors.danger : colors.textPrimary}
              />
            </ListSection>
          )}
        </KeyboardScroll>
      )}
    </BottomSheet>
  );
}
