import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "./Text";
import {
  mobileRewindScopes,
  type MobileRewindFiles,
  type MobileRewindScope,
  type RewindFileScope,
} from "@octant/client-runtime";
import { MOBILE_COPY } from "../copy";
import { ToolButton } from "./ToolButton";
import { SwitchRow } from "./SwitchRow";
import { MIN_TAP_TARGET } from "./touchTarget";
import { radii, space, typography, useTheme } from "../../design-system";
import { BottomSheet } from "./BottomSheet";
import { t, tShared } from "../language/translate";

export type RewindSheetFiles = MobileRewindFiles | { readonly kind: "loading" };

export interface RewindSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  /** Turns the rewind removes; undefined while the host is asked. */
  readonly removedTurns: number | undefined;
  /** Whether the first message it removes is the person's, and so comes back to edit. */
  readonly returnsMessage: boolean;
  readonly files: RewindSheetFiles;
  /** How the conversation continues after it, when the host said. */
  readonly rollback?: "native" | "handoff";
  readonly busy: boolean;
  /** Why the preview or the rewind did not go through. */
  readonly message?: string;
  readonly onRewind: (scope: MobileRewindScope, fileScope: RewindFileScope) => void;
}

const SCOPE_LABEL: Readonly<Record<MobileRewindScope, string>> = {
  both: MOBILE_COPY.rewindScopeBoth,
  conversation: MOBILE_COPY.rewindScopeConversation,
  files: MOBILE_COPY.rewindScopeFiles,
};

/**
 * The one question before a rewind, as on the desktop: what leaves the
 * conversation and which files would be overwritten, before anything changes.
 * Files that cannot come back leave the conversation as the only choice, with
 * the reason beside it.
 */
export function RewindSheet(props: RewindSheetProps) {
  const { colors } = useTheme("sheet");
  const files = props.files;
  const scopes = files.kind === "loading" ? (["conversation"] as const) : mobileRewindScopes(files);
  const [scope, setScope] = useState<MobileRewindScope>("both");
  const [wholeFolder, setWholeFolder] = useState(false);
  const previewId = files.kind === "changes" ? files.previewOperationId : undefined;
  useEffect(() => {
    if (props.visible) setScope("both");
    setWholeFolder(false);
  }, [props.visible, previewId]);
  const chosen = scopes.includes(scope) ? scope : "conversation";
  const ready =
    props.removedTurns !== undefined &&
    files.kind !== "loading" &&
    (chosen === "conversation" ||
      wholeFolder ||
      (files.kind === "changes" && files.threadPaths.length > 0));
  const takesFiles = chosen !== "conversation";
  const takesConversation = chosen !== "files";
  const styles = useMemo(
    () =>
      StyleSheet.create({
        body: { paddingHorizontal: space.md, gap: space.sm },
        text: {
          color: colors.textSecondary,
          fontSize: typography.body.fontSize,
          lineHeight: 20,
        },
        meta: {
          color: colors.textTertiary,
          fontSize: typography.meta.fontSize,
          lineHeight: 16,
        },
        section: {
          color: colors.textPrimary,
          fontSize: typography.caption.fontSize,
          fontWeight: "600",
        },
        path: {
          color: colors.textPrimary,
          fontSize: typography.caption.fontSize,
          lineHeight: 18,
        },
        error: {
          color: colors.danger,
          fontSize: typography.caption.fontSize,
          lineHeight: 18,
        },
        scopes: { flexDirection: "row", flexWrap: "wrap", gap: space.xs },
        scope: {
          minHeight: MIN_TAP_TARGET,
          justifyContent: "center",
          paddingVertical: 8,
          paddingHorizontal: 12,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.edge,
          backgroundColor: colors.control,
        },
        scopeOn: { backgroundColor: colors.send, borderColor: colors.send },
        scopeLabel: {
          color: colors.textPrimary,
          fontSize: typography.caption.fontSize,
          fontWeight: "500",
        },
        scopeLabelOn: { color: colors.sendLabel },
        actions: {
          flexDirection: "row",
          justifyContent: "flex-end",
          flexWrap: "wrap",
          gap: space.sm,
          paddingTop: space.sm,
        },
      }),
    [colors],
  );
  const removed = props.removedTurns;
  return (
    <BottomSheet
      dismissible={!props.busy}
      onClose={props.onClose}
      testID="mobile-rewind-sheet"
      title={MOBILE_COPY.rewindSheetTitle}
      visible={props.visible}
    >
      <ScrollView contentContainerStyle={styles.body}>
        <Text style={styles.text} testID="mobile-rewind-detail">
          {removed === undefined
            ? MOBILE_COPY.rewindReading
            : !takesConversation
              ? t(
                  "Your conversation stays as it is. Selected files go back to how they were before this message.",
                )
              : removed === 1
                ? t`This removes this message and its reply from the conversation. ${props.returnsMessage ? MOBILE_COPY.rewindComposerNote : MOBILE_COPY.rewindModelNote}`
                : t`This removes this message and the ${removed - 1} after it from the conversation. ${props.returnsMessage ? MOBILE_COPY.rewindComposerNote : MOBILE_COPY.rewindModelNote}`}
        </Text>
        {scopes.length > 1 ? (
          <View accessibilityRole="radiogroup" style={styles.scopes}>
            {scopes.map((candidate) => (
              <Pressable
                accessibilityRole="radio"
                disabled={props.busy}
                accessibilityState={{ selected: candidate === chosen }}
                key={candidate}
                onPress={() => {
                  setScope(candidate);
                  setWholeFolder(false);
                }}
                style={[styles.scope, candidate === chosen ? styles.scopeOn : null]}
                testID={`mobile-rewind-scope-${candidate}`}
              >
                <Text
                  style={[styles.scopeLabel, candidate === chosen ? styles.scopeLabelOn : null]}
                >
                  {SCOPE_LABEL[candidate]}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        <Text style={styles.section}>{MOBILE_COPY.rewindFilesTitle}</Text>
        {files.kind === "loading" ? (
          <Text style={styles.text}>{MOBILE_COPY.rewindFilesComparing}</Text>
        ) : files.kind === "unchanged" ? (
          <Text style={styles.text}>{MOBILE_COPY.rewindFilesUnchanged}</Text>
        ) : files.kind === "unavailable" ? (
          <Text style={styles.text} testID="mobile-rewind-files-reason">
            {tShared(files.reason)}
          </Text>
        ) : takesFiles ? (
          <>
            <Text style={styles.text}>
              {files.threadPaths.length > 0
                ? t("Changed during this thread’s turns · Restore")
                : t("No files can be matched to this thread’s turns.")}
            </Text>
            {files.threadPaths.map((path) => (
              <Text key={path} style={styles.path}>
                {path}
              </Text>
            ))}
            {files.total > files.threadPaths.length ? (
              <>
                <Text style={styles.text}>
                  {wholeFolder ? t("Other edits · Restore") : t("Other edits · Keep")}
                </Text>
                {files.otherPaths.map((path) => (
                  <Text key={path} style={styles.path}>
                    {path}
                  </Text>
                ))}
                {files.total > files.threadPaths.length + files.otherPaths.length ? (
                  <Text
                    style={styles.meta}
                  >{t`and ${files.total - files.threadPaths.length - files.otherPaths.length} more`}</Text>
                ) : null}
              </>
            ) : null}
            <SwitchRow
              label={t("Restore the whole folder")}
              inset={false}
              disabled={props.busy}
              value={wholeFolder}
              onValueChange={setWholeFolder}
              testID="mobile-rewind-folder"
            />
            <Text style={styles.meta}>
              {wholeFolder
                ? t("This also overwrites your edits and work from other threads.")
                : t(
                    "Your later edits, other threads’ work and files Octant can’t verify stay as they are.",
                  )}
            </Text>
            <Text style={styles.meta}>{MOBILE_COPY.rewindUndoNote}</Text>
          </>
        ) : (
          <Text style={styles.text}>{MOBILE_COPY.rewindFilesStay}</Text>
        )}
        {takesConversation && props.rollback !== undefined ? (
          <Text style={styles.meta}>
            {props.rollback === "native"
              ? MOBILE_COPY.rewindNativeNote
              : MOBILE_COPY.rewindHandoffNote}
          </Text>
        ) : null}
        {props.message === undefined ? null : (
          <Text accessibilityRole="alert" style={styles.error} testID="mobile-rewind-message">
            {tShared(props.message)}
          </Text>
        )}
        <View style={styles.actions}>
          <ToolButton
            label={MOBILE_COPY.rewindCancel}
            disabled={props.busy}
            onPress={props.onClose}
            testID="mobile-rewind-cancel"
          />
          <ToolButton
            destructive
            busy={props.busy}
            disabled={!ready}
            onPress={() => props.onRewind(chosen, wholeFolder ? "folder" : "thread")}
            testID="mobile-rewind-confirm"
            label={
              props.busy
                ? MOBILE_COPY.rewindBusy
                : !takesConversation
                  ? t("Restore files")
                  : takesFiles
                    ? MOBILE_COPY.rewindConfirmFiles
                    : MOBILE_COPY.rewindConfirm
            }
          />
        </View>
      </ScrollView>
    </BottomSheet>
  );
}
