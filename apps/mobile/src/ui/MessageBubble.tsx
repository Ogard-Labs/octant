import { memo, useContext, useMemo, useState } from "react";
import { StyleSheet, View, type ViewProps } from "react-native";
import * as Clipboard from "expo-clipboard";
import type { FolderlessMessagePart, ReplyDetailLevel } from "@octant/contracts";
import type { MobileProviderDirectoryEntry } from "@octant/client-runtime";
import { agentMentionDraft } from "./agentMentionDraft";
import { radii, useTheme } from "../../design-system";
import { MessageActionsDisabledContext } from "./MessageActionsDisabledContext";
import { ThreadLinksContext } from "./threadLinks";
import { MessageActions, type MessageActionItem } from "./MessageActions";
import { MessageBlocks } from "./MessageBlocks";
import { MessageMenu } from "./MessageMenu";
import { ReadAloudContext } from "../voice/ReadAloudContext";
import { READ_ALOUD_COPY } from "../voice/readAloudCopy";
import { MOBILE_COPY } from "../copy";
import { resolveFolderlessMessageParts } from "./messageDocument";
import { ReasoningPart } from "./ReasoningPart";
import { ToolActivity, type ToolCall } from "./ToolActivity";
import { mobileReplyDetailPresentation } from "./replyDetailPresentation";
import {
  messageAccessibility,
  replyHoldsControls,
  sentHoldsControls,
  spokenMessage,
} from "./messageSpeech";
import { useScreenReaderRunning } from "./useScreenReader";
import { messageTime } from "./turnTime";
import { activityLine, transcriptTarget } from "./transcriptLayout";
import { t } from "../language/translate";

export interface MessageBubbleProps {
  /** Only while a reply is growing, so the finished text stays selectable as one. */
  readonly streaming?: boolean | undefined;
  readonly role: string;
  readonly body: string;
  readonly providerDirectory?: ReadonlyArray<MobileProviderDirectoryEntry>;
  readonly agentLabels?: ReadonlyMap<string, string> | undefined;
  /** Structured parts from host when present (preferred over body fences). */
  readonly parts?: ReadonlyArray<FolderlessMessagePart>;
  readonly testID?: string;
  readonly onReplyLayout?: ViewProps["onLayout"];
  /**
   * Show the row of action glyphs under the message at rest: the thread's
   * newest reply does, every other message only once long-pressed. Its
   * actions are in the long-press menu and the screen-reader actions either way.
   */
  readonly actionRow?: boolean;
  /** Extra actions (e.g. Retry) appended after Copy. */
  readonly extraActions?: ReadonlyArray<MessageActionItem>;
  /** Fork from here and Rewind to here; shown under either role's message. */
  readonly turnActions?: ReadonlyArray<MessageActionItem>;
  /** When the message was sent or the reply finished, where the thread says. */
  readonly at?: string | undefined;
  /** The thread's Reply detail level; absent draws Low. */
  readonly replyDetail?: ReplyDetailLevel;
  /**
   * Opens a file the reply cites, by the path as it wrote it; given only
   * where the host can place the path (a checkout thread).
   */
  readonly onOpenCitedFile?: (path: string) => void;
}

type DisplayPart =
  | Exclude<FolderlessMessagePart, { readonly kind: "tool" }>
  | { readonly kind: "tools"; readonly calls: ReadonlyArray<ToolCall> };

/** Joins consecutive tool calls so a run of them draws as one rail. */
function groupToolCalls(parts: ReadonlyArray<FolderlessMessagePart>): ReadonlyArray<DisplayPart> {
  const grouped: Array<DisplayPart> = [];
  for (const part of parts) {
    if (part.kind !== "tool") {
      grouped.push(part);
      continue;
    }
    const call = { name: part.name, status: part.status, summary: part.summary };
    const previous = grouped.at(-1);
    if (previous?.kind === "tools") {
      grouped[grouped.length - 1] = { kind: "tools", calls: [...previous.calls, call] };
    } else {
      grouped.push({ kind: "tools", calls: [call] });
    }
  }
  return grouped;
}

function isUserRole(role: string): boolean {
  const lower = role.toLowerCase();
  return lower === "user" || lower === "human";
}

function isResearchRole(role: string): boolean {
  return role.toLowerCase() === "research";
}

/**
 * Conversation-first message presentation on Distilled glass or flat surfaces:
 * user = control-fill bubble; assistant = reasoning and tool rows, then bare prose.
 */
export const MessageBubble = memo(function MessageBubble(props: MessageBubbleProps) {
  const { colors, increasedContrast } = useTheme();
  const user = isUserRole(props.role);
  const research = isResearchRole(props.role);
  // A long press shows the row on platforms that say when their menu opens.
  const [revealed, setRevealed] = useState(false);
  // A message holding a code block or a link is not heard as one element, so
  // its actions are reached as the row's buttons while a screen reader runs.
  const screenReader = useScreenReaderRunning();
  const disabled = useContext(MessageActionsDisabledContext);
  const readAloud = useContext(ReadAloudContext);
  const reading = !user && readAloud?.activeKey === props.body;
  // A reply being read keeps its Pause and Stop in sight, however old it is.
  const actionRow = !disabled && (props.actionRow === true || revealed || screenReader || reading);
  const heardAsOne = (text: string, actions: ReadonlyArray<MessageActionItem>) =>
    actions.length === 0 ? {} : messageAccessibility(spokenMessage(text), actions);
  const menuTitle = props.at === undefined ? undefined : messageTime(props.at, new Date());
  const parts = useMemo(
    () =>
      groupToolCalls(
        resolveFolderlessMessageParts({
          role: props.role,
          body: props.body,
          ...(props.parts === undefined ? {} : { parts: props.parts }),
        }),
      ),
    [props.body, props.parts, props.role],
  );
  const citedFiles = props.onOpenCitedFile !== undefined;
  const threads = useContext(ThreadLinksContext);
  const holdsControls = useMemo(
    () =>
      user
        ? []
        : parts.map(
            (part) =>
              part.kind === "markdown" &&
              replyHoldsControls(part.text, {
                citedFiles,
                listsThread: (threadId) => threads.titleOf(threadId) !== undefined,
              }),
          ),
    [citedFiles, parts, threads, user],
  );
  // A reply is copied and spoken as it is shown: without its thinking, its tool
  // calls and the blocks meant for the computer.
  const answer = useMemo(
    () =>
      parts
        .flatMap((part) => (part.kind === "markdown" && part.text !== "" ? [part.text] : []))
        .join("\n\n"),
    [parts],
  );

  const readAloudAction: ReadonlyArray<MessageActionItem> =
    user || readAloud === undefined || research || answer === ""
      ? []
      : [
          ...(reading && readAloud.state === "speaking"
            ? [
                {
                  id: "read-aloud-pause",
                  label: READ_ALOUD_COPY.pause,
                  icon: "pause" as const,
                  onPress: readAloud.pause,
                },
              ]
            : []),
          ...(reading && readAloud.state === "paused"
            ? [
                {
                  id: "read-aloud-resume",
                  label: READ_ALOUD_COPY.resume,
                  icon: "play" as const,
                  onPress: readAloud.resume,
                },
              ]
            : []),
          {
            id: "read-aloud",
            label: reading ? MOBILE_COPY.readAloudStop : MOBILE_COPY.readAloud,
            icon: reading ? "stop" : "volume-high-outline",
            onPress: reading ? readAloud.stop : () => readAloud.speak(props.body, answer),
          },
        ];
  const copy: MessageActionItem = {
    id: "copy",
    label: t("Copy"),
    icon: "copy-outline",
    onPress: async () => {
      await Clipboard.setStringAsync(user ? props.body : answer);
    },
  };
  const styles = useMemo(
    () =>
      StyleSheet.create({
        row: { width: "100%" },
        rowUser: { alignItems: "flex-end" },
        rowAssistant: { alignItems: "stretch" },
        // The menu lifts the bubble alone, so it holds the bubble's width.
        userMenu: { alignSelf: "flex-end", maxWidth: "84%" },
        assistantMenu: { alignSelf: "stretch" },
        bubble: {
          borderRadius: radii.bubble,
          paddingHorizontal: 12,
          paddingVertical: 8,
          minWidth: transcriptTarget,
          minHeight: transcriptTarget,
          justifyContent: "center",
        },
        // A person's message: the control fill, no accent and no outline at rest;
        // Increased Contrast adds a strong border (DESIGN.md › Transcript).
        bubbleUser: {
          backgroundColor: colors.userBubble,
          ...(increasedContrast ? { borderWidth: 1, borderColor: colors.hairlineStrong } : null),
        },
        prose: { width: "100%" },
      }),
    [colors, increasedContrast],
  );

  if (user) {
    // The bubble and screen reader share the short label. Copy, rewind and
    // desktop handoff still use the exact recorded prompt.
    const shown = agentMentionDraft(props.body, props.agentLabels, props.providerDirectory).shown;
    const actions = disabled
      ? []
      : [copy, ...(props.extraActions ?? []), ...(props.turnActions ?? [])];
    return (
      <View style={[styles.row, styles.rowUser]} testID={props.testID}>
        <MessageMenu
          actions={actions}
          onReveal={() => setRevealed(true)}
          style={styles.userMenu}
          title={menuTitle}
        >
          <View
            style={[styles.bubble, styles.bubbleUser]}
            {...(sentHoldsControls(shown) ? {} : heardAsOne(shown, actions))}
          >
            <MessageBlocks text={shown} tone="user" />
          </View>
        </MessageMenu>
        {actionRow ? (
          <MessageActions
            actions={actions}
            at={props.at}
            trailing
            {...(props.testID === undefined ? {} : { testID: `${props.testID}-actions` })}
          />
        ) : null}
      </View>
    );
  }

  const actions = disabled
    ? []
    : [
        ...(answer === "" || research ? [] : [copy]),
        ...(research ? [] : (props.extraActions ?? [])),
        ...readAloudAction,
        ...(props.turnActions ?? []),
      ];
  return (
    <View
      onLayout={props.onReplyLayout}
      style={[styles.row, styles.rowAssistant]}
      testID={props.testID}
    >
      <MessageMenu
        actions={actions}
        onReveal={() => setRevealed(true)}
        style={styles.assistantMenu}
        title={menuTitle}
      >
        <View style={activityLine}>
          {parts.map((part, index) => {
            // The level is in the key so a change of level remounts each panel
            // at the new level, dropping a choice made by hand at the old one.
            const level = props.replyDetail ?? "low";
            const key = `${part.kind}:${index}:${level}`;
            if (part.kind === "reasoning") {
              const presentation = mobileReplyDetailPresentation(level, part.text);
              return (
                <ReasoningPart
                  defaultExpanded={presentation.reasoningExpanded}
                  key={key}
                  preview={presentation.reasoningPreview}
                >
                  <MessageBlocks text={part.text} tone="thinking" />
                </ReasoningPart>
              );
            }
            if (part.kind === "tools") {
              const presentation = mobileReplyDetailPresentation(level, "");
              return (
                <ToolActivity
                  calls={part.calls}
                  defaultDetailOpen={presentation.toolDetailOpen}
                  defaultOpen={presentation.toolCallsOpen}
                  key={key}
                />
              );
            }
            return (
              <View
                key={key}
                style={styles.prose}
                {...(holdsControls[index] === true ? {} : heardAsOne(part.text, actions))}
                {...(props.testID === undefined ? {} : { testID: `${props.testID}-prose` })}
              >
                <MessageBlocks
                  {...(props.onOpenCitedFile === undefined
                    ? {}
                    : { onOpenCitedFile: props.onOpenCitedFile })}
                  text={part.text}
                  streaming={props.streaming}
                  tone="assistant"
                />
              </View>
            );
          })}
        </View>
      </MessageMenu>
      {actionRow && actions.length > 0 ? (
        <MessageActions
          actions={actions}
          at={props.at}
          {...(props.testID === undefined ? {} : { testID: `${props.testID}-actions` })}
        />
      ) : null}
    </View>
  );
});
