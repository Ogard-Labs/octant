import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { ThemeSwitch } from "../ui/ThemeSwitch";
import * as Clipboard from "expo-clipboard";
import {
  changeMobileCanvasTag,
  decideMobileCanvasExport,
  listMobileArtifactLibrary,
  listMobileCanvasPublicShares,
  loadMobileCanvas,
  loadMobileCanvasChoiceAnswers,
  loadMobileCanvasNetworkAccess,
  prepareMobileCanvasExport,
  reviseMobileCanvasDocument,
  revokeMobileCanvasPublicShare,
  setMobileCanvasNetworkAccess,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import {
  CANVAS_EXPORT_LINK_PASSWORD_MAX_CHARS,
  CANVAS_EXPORT_LINK_PASSWORD_MIN_CHARS,
  canvasTableRowCells,
  decodeCanvasExportPrepareRequest,
  decodeCanvasId,
  decodeUtcTimestamp,
  type CanvasBlock,
  type CanvasChoiceAnswer,
  type CanvasExportApprovalCard,
  type CanvasPlanBlock,
  type CanvasVersion,
} from "@octant/contracts";
import type {
  CanvasPublicShareList,
  CanvasPublicShareRecord,
} from "@octant/contracts/canvas-public-share";
import { decodeCanvasTagCommand } from "@octant/contracts/canvas-tags";
import {
  canvasDocumentProse,
  canvasPlainProse,
  canvasPlainReading,
  type CanvasDocumentProse,
} from "@octant/domain/canvas-document-policy";
import { CanvasLookPalette, radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { ToolButton } from "../ui/ToolButton";
import { Icon } from "../ui/Icon";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { HighlightedCode } from "../ui/HighlightedCode";
import { useCodeHighlight } from "../ui/useCodeHighlight";
import { Text, TextInput } from "../ui/Text";
import {
  buildBoardDocumentReviseCommand,
  canMutateCanvasOnPhone,
  canvasHasRunningDesign,
} from "./canvasBoardEdits";
import { CanvasBoardEditor } from "./CanvasBoardEditor";
import { CanvasDeckView } from "./CanvasDeckView";
import { CanvasWhiteboardView } from "./CanvasWhiteboardView";
import { copyCanvasSnapshot } from "./canvasSnapshot";
import { reconcileChoiceAnswersState, type ChoiceAnswersSnapshot } from "./canvasChoiceState";
import { InlineCanvasBlock } from "./InlineCanvasBlock";
import { InlineChoiceQuickReply } from "./InlineChoiceQuickReply";
import { t, tShared } from "../language/translate";

export interface CanvasDetailViewProps {
  readonly transport: MobileRemoteTransport;
  /** Paired computer origin for ticketed interactive design previews. */
  readonly origin?: string | undefined;
  readonly canvasId: string;
  readonly initialTitle?: string | undefined;
  readonly initialTags?: ReadonlyArray<string> | undefined;
  readonly actsAsHostPerson: boolean;
  readonly watchingOnly: boolean;
  readonly stale: boolean;
  readonly onBack?: (() => void) | undefined;
  readonly onTagsChanged?: ((canvasId: string, tags: ReadonlyArray<string>) => void) | undefined;
  readonly copyText?: ((text: string) => Promise<void>) | undefined;
  /** A block to open at, such as a design sent from the computer. */
  readonly focusBlockId?: string | undefined;
  /** Told the Canvas's title once it is read. */
  readonly onTitle?: ((canvasId: string, title: string) => void) | undefined;
}

const LINK_EXPIRY_DAYS: ReadonlyArray<number> = [1, 7, 30, 90, 365];
const NEVER_EXPIRES = "never";

const SHARE_STATUS_LABEL: Readonly<Record<CanvasPublicShareRecord["status"], string>> = {
  active: t("Active"),
  expired: t("Expired"),
  revoking: t("Revoking"),
  revoked: t("Revoked"),
};

function expiryChoices(defaultDays: number): ReadonlyArray<number> {
  return LINK_EXPIRY_DAYS.includes(defaultDays)
    ? LINK_EXPIRY_DAYS
    : [...LINK_EXPIRY_DAYS, defaultDays].sort((a, b) => a - b);
}

function expiryLabel(days: number): string {
  return days === 1 ? t("1 day") : t`${days} days`;
}

/**
 * Full phone view of one Canvas: readable blocks, snapshot copy, tag display
 * and editing, public-link viewing/creation/copying/revocation, board card and
 * column editing, and the per-design network switch.
 *
 * Every mutation control is hidden unless `actsAsHostPerson && !watchingOnly && !stale`,
 * and every mutation route is independently enforced on the server.
 */
export function CanvasDetailView(props: CanvasDetailViewProps) {
  const {
    transport,
    canvasId,
    actsAsHostPerson,
    watchingOnly,
    stale,
    onBack,
    onTagsChanged,
    copyText,
  } = props;
  const { colors } = useTheme();
  const canMutate = canMutateCanvasOnPhone({ actsAsHostPerson, watchingOnly, stale });

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string>();
  const [version, setVersion] = useState<CanvasVersion>();
  // Figure numbers and footnotes are the document's, counted as every other
  // surface counts them, so the phone reads "Figure 2" where the desktop does.
  const prose = useMemo(
    () => (version === undefined ? undefined : canvasDocumentProse(version.definition.blocks)),
    [version],
  );
  const [notice, setNotice] = useState<string>();
  const [boardBusy, setBoardBusy] = useState(false);

  const [tags, setTags] = useState<ReadonlyArray<string>>(props.initialTags ?? []);
  const [tagDraft, setTagDraft] = useState("");
  const [tagBusy, setTagBusy] = useState(false);
  const [tagError, setTagError] = useState<string>();

  const [publicShares, setPublicShares] = useState<CanvasPublicShareList>();
  const [publicSharesError, setPublicSharesError] = useState<string>();
  const [publicLinkBusy, setPublicLinkBusy] = useState(false);
  const [publicLinkNotice, setPublicLinkNotice] = useState<string>();
  const [approvalCard, setApprovalCard] = useState<CanvasExportApprovalCard>();
  const [linkExpiry, setLinkExpiry] = useState("7");
  const [linkPassword, setLinkPassword] = useState("");
  const [confirmingRevokeId, setConfirmingRevokeId] = useState<string>();

  const [networkAllowed, setNetworkAllowed] = useState<boolean>();
  const [networkBusy, setNetworkBusy] = useState(false);
  const [networkMessage, setNetworkMessage] = useState<string>();
  const [choiceState, setChoiceState] = useState<ChoiceAnswersSnapshot>({
    answers: [],
    sequence: 0,
  });
  const loadedCanvasIdRef = useRef(canvasId);

  const writeClipboard = useCallback(
    async (text: string) => {
      if (copyText !== undefined) {
        await copyText(text);
        return;
      }
      await Clipboard.setStringAsync(text);
    },
    [copyText],
  );

  const loadShares = useCallback(async () => {
    try {
      const shares = await listMobileCanvasPublicShares(transport, canvasId);
      setPublicShares(shares);
      setPublicSharesError(undefined);
    } catch {
      setPublicSharesError(t("Public links could not be read from this computer."));
    }
  }, [canvasId, transport]);

  // Read through a ref, so a parent's new callback never reloads the Canvas.
  const onTitleRef = useRef(props.onTitle);
  onTitleRef.current = props.onTitle;
  const reloadCanvas = useCallback(async () => {
    const outcome = await loadMobileCanvas(transport, canvasId);
    if (outcome.kind === "ready") {
      setVersion(outcome.version);
      setLoadError(undefined);
      onTitleRef.current?.(canvasId, outcome.version.definition.title);
      return outcome.version;
    }
    setLoadError(
      outcome.kind === "unavailable" ? outcome.reason : t("This artifact is not available here."),
    );
    return undefined;
  }, [canvasId, transport]);

  // Opened at a block, the view scrolls to it once the block and the blocks
  // around it are laid out, and only once.
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const focusBlockId = props.focusBlockId;
  const focusAt = useRef<{ blocks?: number; block?: number; done: boolean }>({ done: false });
  useEffect(() => {
    focusAt.current = { done: false };
  }, [canvasId, focusBlockId]);
  const scrollToFocus = () => {
    const at = focusAt.current;
    if (at.done || at.blocks === undefined || at.block === undefined) return;
    at.done = true;
    scrollRef.current?.scrollTo({
      y: Math.max(0, at.blocks + at.block - space.md),
      animated: false,
    });
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(undefined);
    setNotice(undefined);
    setApprovalCard(undefined);
    setConfirmingRevokeId(undefined);
    if (loadedCanvasIdRef.current !== canvasId) {
      loadedCanvasIdRef.current = canvasId;
      setChoiceState({ answers: [], sequence: 0 });
    }
    void (async () => {
      try {
        const loaded = await reloadCanvas();
        if (!active) return;
        if (
          loaded !== undefined &&
          loaded.definition.blocks.some((block) => block.kind === "choice")
        ) {
          const ans = await loadMobileCanvasChoiceAnswers(transport, canvasId).catch(
            () => undefined,
          );
          if (active && ans?.kind === "ready") {
            setChoiceState((current) =>
              reconcileChoiceAnswersState(current, {
                answers: ans.answers,
                sequence: ans.sequence,
              }),
            );
          }
        }
        await loadShares();
        if (!active) return;
        if (props.initialTags === undefined) {
          const library = await listMobileArtifactLibrary(transport, { tab: "all" }).catch(
            () => undefined,
          );
          if (active && library !== undefined) {
            const match = library.entries.find((entry) => String(entry.canvasId) === canvasId);
            if (match?.tags !== undefined) setTags(match.tags);
          }
        }
        if (canMutate && loaded !== undefined && canvasHasRunningDesign(loaded)) {
          const network = await loadMobileCanvasNetworkAccess(transport, canvasId).catch(
            () => undefined,
          );
          if (!active) return;
          if (network?.kind === "canvas-network-access") {
            setNetworkAllowed(network.allowed);
            setNetworkMessage(undefined);
          } else if (network?.kind === "canvas-network-access-refused") {
            setNetworkMessage(network.message);
          }
        } else if (active) {
          setNetworkAllowed(undefined);
        }
      } catch {
        if (active) setLoadError(t("Could not load this artifact from the host."));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [canMutate, canvasId, loadShares, props.initialTags, reloadCanvas, transport]);

  const handleCopySnapshot = async () => {
    if (version === undefined) return;
    const result = await copyCanvasSnapshot(version, writeClipboard);
    setNotice(result.status === "copied" ? MOBILE_COPY.canvasSnapshotCopied : result.message);
  };

  const handleCommitBoard = async (updatedBlock: CanvasPlanBlock): Promise<boolean> => {
    if (version === undefined || !canMutate || boardBusy) return false;
    setBoardBusy(true);
    setNotice(undefined);
    try {
      const command = buildBoardDocumentReviseCommand({ version, updatedBlock });
      const result = await reviseMobileCanvasDocument(transport, command);
      if (result.kind === "accepted") {
        // Optimistically update the local block and refresh from the host so
        // the next edit targets the new sequence.
        const reloaded = await reloadCanvas().catch(() => undefined);
        if (reloaded === undefined) {
          setVersion({
            ...version,
            versionId: result.versionId,
            sequence: result.sequence,
            definition: {
              ...version.definition,
              blocks: version.definition.blocks.map((block) =>
                String(block.blockId) === String(updatedBlock.blockId) ? updatedBlock : block,
              ),
            },
          });
        }
        return true;
      }
      setNotice(result.message);
      return false;
    } catch {
      setNotice(t("Could not save board change on the host."));
      return false;
    } finally {
      setBoardBusy(false);
    }
  };

  const handleTagChange = async (kind: "canvas-tag-add" | "canvas-tag-remove", rawTag: string) => {
    if (!canMutate || tagBusy) return;
    const trimmed = rawTag.trim();
    if (trimmed.length === 0) return;
    const decoded = decodeCanvasTagCommand({
      kind,
      canvasId: decodeCanvasId(canvasId),
      tag: trimmed,
      issuedAt: decodeUtcTimestamp(new Date().toISOString()),
    });
    if (decoded._tag !== "Success") {
      setTagError(t("Tags use letters, numbers, and hyphens."));
      return;
    }
    setTagBusy(true);
    setTagError(undefined);
    try {
      const result = await changeMobileCanvasTag(transport, decoded.success);
      if (result.kind === "accepted") {
        setTags(result.tags);
        if (kind === "canvas-tag-add") setTagDraft("");
        onTagsChanged?.(canvasId, result.tags);
      } else {
        setTagError(result.message);
      }
    } catch {
      setTagError(t("Could not update tag on this computer."));
    } finally {
      setTagBusy(false);
    }
  };

  const handleCopyShareUrl = async (url: string) => {
    try {
      await writeClipboard(url);
      setPublicLinkNotice(MOBILE_COPY.canvasPublicLinkCopied);
    } catch {
      setPublicLinkNotice(MOBILE_COPY.canvasPublicLinkCopyFailed);
    }
  };

  const handlePreparePublicLink = async () => {
    if (!canMutate || version === undefined || publicLinkBusy) return;
    setPublicLinkBusy(true);
    setPublicLinkNotice(undefined);
    try {
      const result = await prepareMobileCanvasExport(
        transport,
        decodeCanvasExportPrepareRequest({
          schemaVersion: 1,
          kind: "canvas-export-prepare",
          canvasId: version.canvasId,
          versionId: version.versionId,
          expectedSequence: version.sequence,
          targetId: "public-link",
          format: "share-document",
        }),
      );
      if (result.kind === "approval") {
        setApprovalCard(result.card);
        setLinkExpiry(String(result.card.destinationLinkTerms?.defaultExpiryDays ?? 7));
        setLinkPassword("");
      } else {
        setPublicLinkNotice(result.message);
      }
    } catch {
      setPublicLinkNotice(t("Could not prepare public link."));
    } finally {
      setPublicLinkBusy(false);
    }
  };

  const handleDecidePublicLink = async (decision: "approved" | "denied") => {
    if (!canMutate || version === undefined || approvalCard === undefined || publicLinkBusy) return;
    const terms = approvalCard.destinationLinkTerms;
    const password = terms?.allowsPassword === true ? linkPassword : "";
    if (
      decision === "approved" &&
      password.length > 0 &&
      (password.length < CANVAS_EXPORT_LINK_PASSWORD_MIN_CHARS ||
        password.length > CANVAS_EXPORT_LINK_PASSWORD_MAX_CHARS)
    ) {
      setPublicLinkNotice(
        t`A password needs at least ${CANVAS_EXPORT_LINK_PASSWORD_MIN_CHARS} characters.`,
      );
      return;
    }
    setPublicLinkBusy(true);
    setPublicLinkNotice(undefined);
    try {
      const result = await decideMobileCanvasExport(transport, {
        schemaVersion: 1,
        kind: "canvas-export-decision",
        canvasId: version.canvasId,
        approvalId: approvalCard.approvalId,
        decision,
        ...(terms === undefined || decision !== "approved"
          ? {}
          : {
              link: {
                expiry:
                  linkExpiry === NEVER_EXPIRES
                    ? { kind: "never" as const }
                    : { kind: "days" as const, days: Number(linkExpiry) },
                ...(password.length === 0 ? {} : { password }),
              },
            }),
      });
      setApprovalCard(undefined);
      setLinkPassword("");
      if (result.kind === "exported") {
        const outcome = result.record.outcome;
        const receiptLocation =
          outcome.kind === "receipt"
            ? outcome.receipt.kind === "link"
              ? outcome.receipt.href
              : outcome.receipt.kind === "path"
                ? outcome.receipt.path
                : outcome.receipt.remoteId
            : undefined;
        setPublicLinkNotice(
          receiptLocation === undefined
            ? t("Public link published.")
            : t`Published ${receiptLocation}`,
        );
        await loadShares();
      } else if (result.kind === "unrecorded") {
        setPublicLinkNotice(result.message);
        await loadShares();
      } else {
        setPublicLinkNotice(result.message);
      }
    } catch {
      setPublicLinkNotice(t("Could not publish public link."));
    } finally {
      setPublicLinkBusy(false);
    }
  };

  const handleRevokePublicShare = async (share: CanvasPublicShareRecord) => {
    if (!canMutate || publicLinkBusy) return;
    setPublicLinkBusy(true);
    setPublicLinkNotice(undefined);
    try {
      const result = await revokeMobileCanvasPublicShare(transport, {
        schemaVersion: 1,
        kind: "canvas-public-share-revoke",
        canvasId: share.canvasId,
        publicShareId: share.publicShareId,
      });
      setConfirmingRevokeId(undefined);
      setPublicLinkNotice(
        result.kind === "revoked" ? MOBILE_COPY.canvasPublicLinkRevoked : result.message,
      );
      await loadShares();
    } catch {
      setConfirmingRevokeId(undefined);
      setPublicLinkNotice(t("The link could not be revoked."));
    } finally {
      setPublicLinkBusy(false);
    }
  };

  const handleToggleNetwork = async (allowed: boolean) => {
    if (!canMutate || version === undefined || networkBusy) return;
    setNetworkBusy(true);
    setNetworkMessage(undefined);
    try {
      const result = await setMobileCanvasNetworkAccess(transport, {
        schemaVersion: 1,
        kind: "set-canvas-network-access",
        canvasId: version.canvasId,
        allowed,
      });
      if (result.kind === "canvas-network-access") {
        setNetworkAllowed(result.allowed);
      } else {
        setNetworkMessage(result.message);
      }
    } catch {
      setNetworkMessage(t("Could not update the artifact's network access."));
    } finally {
      setNetworkBusy(false);
    }
  };

  const title = formatScreenshotSafeLabel(
    version?.definition.title ?? props.initialTitle ?? t("Artifact"),
  );
  const hasRunningDesign = version !== undefined && canvasHasRunningDesign(version);
  const hasActiveShare = publicShares?.shares.some((share) => share.status === "active") === true;
  const publicLinksConfigured =
    publicShares !== undefined && publicShares.enabled && publicShares.serviceUrl !== "";

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      ref={scrollRef}
      testID="mobile-canvas-detail"
    >
      {onBack === undefined ? null : (
        <Pressable
          accessibilityRole="button"
          onPress={onBack}
          style={styles.backRow}
          testID="mobile-canvas-back"
        >
          <Icon color={colors.accent} name="chevron-back" size={18} />
          <Text style={[styles.backLabel, { color: colors.accent }]}>
            {MOBILE_COPY.canvasesTitle}
          </Text>
        </Pressable>
      )}

      {loading ? (
        <ActivityIndicator color={colors.accent} style={styles.spinner} />
      ) : loadError !== undefined || version === undefined ? (
        <ListSection>
          <ListNote
            last
            text={tShared(loadError) ?? t("This artifact is unavailable.")}
            tone={colors.danger}
          />
        </ListSection>
      ) : (
        <>
          <View style={styles.headerBlock}>
            <Text style={[styles.title, { color: colors.textStrong }]} testID="mobile-canvas-title">
              {title}
            </Text>
            <Text style={[styles.meta, { color: colors.textTertiary }]}>
              {t`Version ${version.sequence}`}
            </Text>
            <View style={styles.headerActions}>
              <ToolButton
                label={MOBILE_COPY.canvasCopySnapshot}
                onPress={() => void handleCopySnapshot()}
                testID="mobile-canvas-copy-snapshot"
              />
            </View>
            {notice === undefined ? null : (
              <Text
                style={[styles.notice, { color: colors.textSecondary }]}
                testID="mobile-canvas-notice"
              >
                {tShared(notice)}
              </Text>
            )}
          </View>

          <CanvasLookPalette
            brand={version.definition.designSystem?.brand}
            lookStyle={styles.lookBlocks}
            onLayout={(event) => {
              focusAt.current.blocks = event.nativeEvent.layout.y;
              scrollToFocus();
            }}
            style={styles.blocks}
            testID="mobile-canvas-blocks"
          >
            {version.definition.blocks.map((block) => {
              const summary = (
                <CanvasBlockSummary
                  block={block}
                  {...(prose === undefined ? {} : { prose })}
                  blocks={version.definition.blocks}
                  boardBusy={boardBusy}
                  canvasId={canvasId}
                  choiceAnswers={choiceState.answers}
                  choiceSequence={choiceState.sequence}
                  editable={canMutate}
                  key={`${String(block.blockId)}:${String(version.versionId)}`}
                  onChoiceAnswersSaved={(saved, nextSequence) => {
                    setChoiceState((current) =>
                      reconcileChoiceAnswersState(current, {
                        answers: saved,
                        sequence: nextSequence,
                      }),
                    );
                  }}
                  onCommitBoard={handleCommitBoard}
                  origin={props.origin}
                  transport={transport}
                  versionId={String(version.versionId)}
                />
              );
              return String(block.blockId) === focusBlockId ? (
                <View
                  key={`${String(block.blockId)}:${String(version.versionId)}`}
                  onLayout={(event) => {
                    focusAt.current.block = event.nativeEvent.layout.y;
                    scrollToFocus();
                  }}
                  testID="mobile-canvas-focused-block"
                >
                  {summary}
                </View>
              ) : (
                summary
              );
            })}
            <CanvasDocumentNotes prose={prose} />
          </CanvasLookPalette>

          {canMutate && hasRunningDesign ? (
            <ListSection
              testID="mobile-canvas-network-section"
              title={MOBILE_COPY.canvasNetworkTitle}
            >
              <View style={styles.paddedSection}>
                <View style={styles.switchRow}>
                  <Text style={[styles.rowHeading, { color: colors.textStrong }]}>
                    {MOBILE_COPY.canvasNetworkTitle}
                  </Text>
                  <ThemeSwitch
                    accessibilityLabel={MOBILE_COPY.canvasNetworkTitle}
                    disabled={networkBusy}
                    onValueChange={(next) => void handleToggleNetwork(next)}
                    testID="mobile-canvas-network-switch"
                    value={networkAllowed === true}
                  />
                </View>
                <Text style={[styles.helperText, { color: colors.textSecondary }]}>
                  {MOBILE_COPY.canvasNetworkWarning}
                </Text>
                {networkAllowed === true ? (
                  <Text style={[styles.helperText, { color: colors.textTertiary }]}>
                    {MOBILE_COPY.canvasNetworkActiveNote}
                  </Text>
                ) : null}
                {networkMessage === undefined ? null : (
                  <Text
                    style={[styles.helperText, { color: colors.danger }]}
                    testID="mobile-canvas-network-error"
                  >
                    {tShared(networkMessage)}
                  </Text>
                )}
              </View>
            </ListSection>
          ) : null}

          <ListSection testID="mobile-canvas-tags-section" title={MOBILE_COPY.canvasTagsTitle}>
            <View style={styles.paddedSection}>
              {tags.length === 0 ? (
                <Text style={[styles.helperText, { color: colors.textTertiary }]}>
                  {MOBILE_COPY.canvasTagsEmpty}
                </Text>
              ) : (
                <View style={styles.tagRow}>
                  {tags.map((tag) => (
                    <View
                      key={tag}
                      style={[
                        styles.tagPill,
                        { backgroundColor: colors.control, borderColor: colors.hairlineStrong },
                      ]}
                      testID={`mobile-canvas-tag-${tag}`}
                    >
                      <Text style={[styles.tagText, { color: colors.textPrimary }]}>{tag}</Text>
                      {canMutate ? (
                        <Pressable
                          accessibilityLabel={t`Remove tag ${tag}`}
                          accessibilityRole="button"
                          disabled={tagBusy}
                          hitSlop={6}
                          onPress={() => void handleTagChange("canvas-tag-remove", tag)}
                          testID={`mobile-canvas-tag-remove-${tag}`}
                        >
                          <Icon
                            color={colors.textSecondary}
                            name="close-circle-outline"
                            size={16}
                          />
                        </Pressable>
                      ) : null}
                    </View>
                  ))}
                </View>
              )}
              {canMutate ? (
                <View style={styles.inlineRow}>
                  <TextInput
                    autoCapitalize="none"
                    onChangeText={setTagDraft}
                    placeholder={MOBILE_COPY.canvasTagPlaceholder}
                    placeholderTextColor={colors.textTertiary}
                    style={[
                      styles.input,
                      styles.flexInput,
                      { color: colors.textPrimary, borderColor: colors.hairlineStrong },
                    ]}
                    testID="mobile-canvas-tag-input"
                    value={tagDraft}
                  />
                  <ToolButton
                    disabled={tagBusy || tagDraft.trim().length === 0}
                    label={MOBILE_COPY.canvasTagAdd}
                    onPress={() => void handleTagChange("canvas-tag-add", tagDraft)}
                    testID="mobile-canvas-tag-add"
                  />
                </View>
              ) : null}
              {tagError === undefined ? null : (
                <Text
                  style={[styles.helperText, { color: colors.danger }]}
                  testID="mobile-canvas-tag-error"
                >
                  {tShared(tagError)}
                </Text>
              )}
            </View>
          </ListSection>

          <ListSection
            testID="mobile-canvas-public-links-section"
            title={MOBILE_COPY.canvasPublicLinksTitle}
          >
            {publicSharesError !== undefined ? (
              <ListNote last text={tShared(publicSharesError)} tone={colors.textSecondary} />
            ) : publicShares === undefined ? (
              <ListNote last text={t("Reading public links…")} tone={colors.textSecondary} />
            ) : (
              <View style={styles.paddedSection}>
                {publicShares.shares.length === 0 ? (
                  <Text style={[styles.helperText, { color: colors.textTertiary }]}>
                    {publicLinksConfigured
                      ? MOBILE_COPY.canvasPublicLinksEmpty
                      : MOBILE_COPY.canvasPublicLinksOff}
                  </Text>
                ) : (
                  publicShares.shares.map((share) => {
                    const shareKey = String(share.publicShareId);
                    const confirming = confirmingRevokeId === shareKey;
                    return (
                      <View
                        key={shareKey}
                        style={[styles.shareCard, { borderColor: colors.hairline }]}
                        testID={`mobile-canvas-public-link-${shareKey}`}
                      >
                        <Text selectable style={[styles.shareUrl, { color: colors.textPrimary }]}>
                          {share.url}
                        </Text>
                        <Text style={[styles.meta, { color: colors.textSecondary }]}>
                          {[
                            SHARE_STATUS_LABEL[share.status],
                            share.expiresAt === null
                              ? t("Never expires")
                              : t`Expires ${share.expiresAt.slice(0, 10)}`,
                            share.passwordProtected ? t("Password") : undefined,
                          ]
                            .filter((part) => part !== undefined)
                            .join(" · ")}
                        </Text>
                        {share.status === "revoked" ? null : (
                          <View style={styles.inlineRow}>
                            <ToolButton
                              label={MOBILE_COPY.canvasPublicLinkCopy}
                              onPress={() => void handleCopyShareUrl(share.url)}
                              testID={`mobile-canvas-public-link-copy-${shareKey}`}
                            />
                            {canMutate && share.status !== "revoking" ? (
                              confirming ? (
                                <>
                                  <ToolButton
                                    disabled={publicLinkBusy}
                                    label={MOBILE_COPY.canvasPublicLinkRevokeConfirm}
                                    onPress={() => void handleRevokePublicShare(share)}
                                    primary
                                    testID={`mobile-canvas-public-link-revoke-confirm-${shareKey}`}
                                  />
                                  <ToolButton
                                    disabled={publicLinkBusy}
                                    label={MOBILE_COPY.canvasPublicLinkCancel}
                                    onPress={() => setConfirmingRevokeId(undefined)}
                                    testID={`mobile-canvas-public-link-revoke-cancel-${shareKey}`}
                                  />
                                </>
                              ) : (
                                <ToolButton
                                  disabled={publicLinkBusy}
                                  label={MOBILE_COPY.canvasPublicLinkRevoke}
                                  onPress={() => setConfirmingRevokeId(shareKey)}
                                  testID={`mobile-canvas-public-link-revoke-${shareKey}`}
                                />
                              )
                            ) : null}
                          </View>
                        )}
                      </View>
                    );
                  })
                )}

                {canMutate && publicLinksConfigured && approvalCard === undefined ? (
                  <ToolButton
                    disabled={publicLinkBusy}
                    label={
                      hasActiveShare
                        ? MOBILE_COPY.canvasPublicLinkUpdate
                        : MOBILE_COPY.canvasPublicLinkCreate
                    }
                    onPress={() => void handlePreparePublicLink()}
                    primary
                    testID="mobile-canvas-public-link-create"
                  />
                ) : null}

                {canMutate && approvalCard !== undefined ? (
                  <View
                    style={[
                      styles.approvalBox,
                      { backgroundColor: colors.control, borderColor: colors.hairlineStrong },
                    ]}
                    testID="mobile-canvas-public-link-approval"
                  >
                    <Text style={[styles.rowHeading, { color: colors.textStrong }]}>
                      {approvalCard.destinationLabel}
                    </Text>
                    <Text
                      style={[styles.helperText, { color: colors.textSecondary }]}
                    >{t`Review before publishing to ${publicShares.serviceUrl}.`}</Text>
                    {approvalCard.destinationLinkTerms === undefined ? null : (
                      <>
                        <View style={styles.tagRow}>
                          {expiryChoices(approvalCard.destinationLinkTerms.defaultExpiryDays).map(
                            (days) => {
                              const value = String(days);
                              const selected = linkExpiry === value;
                              return (
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityState={{ selected }}
                                  key={value}
                                  onPress={() => setLinkExpiry(value)}
                                  style={[
                                    styles.tagPill,
                                    {
                                      borderColor: selected ? colors.accent : colors.hairlineStrong,
                                      backgroundColor: selected ? colors.selection : "transparent",
                                    },
                                  ]}
                                  testID={`mobile-canvas-public-link-expiry-${value}`}
                                >
                                  <Text
                                    style={[
                                      styles.tagText,
                                      { color: selected ? colors.accent : colors.textPrimary },
                                    ]}
                                  >
                                    {expiryLabel(days)}
                                  </Text>
                                </Pressable>
                              );
                            },
                          )}
                          <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ selected: linkExpiry === NEVER_EXPIRES }}
                            onPress={() => setLinkExpiry(NEVER_EXPIRES)}
                            style={[
                              styles.tagPill,
                              {
                                borderColor:
                                  linkExpiry === NEVER_EXPIRES
                                    ? colors.accent
                                    : colors.hairlineStrong,
                                backgroundColor:
                                  linkExpiry === NEVER_EXPIRES ? colors.selection : "transparent",
                              },
                            ]}
                            testID="mobile-canvas-public-link-expiry-never"
                          >
                            <Text
                              style={[
                                styles.tagText,
                                {
                                  color:
                                    linkExpiry === NEVER_EXPIRES
                                      ? colors.accent
                                      : colors.textPrimary,
                                },
                              ]}
                            >
                              {t("Never")}
                            </Text>
                          </Pressable>
                        </View>
                        {approvalCard.destinationLinkTerms.allowsPassword ? (
                          <TextInput
                            onChangeText={setLinkPassword}
                            placeholder={MOBILE_COPY.canvasPublicLinkPasswordPlaceholder}
                            placeholderTextColor={colors.textTertiary}
                            secureTextEntry
                            style={[
                              styles.input,
                              { color: colors.textPrimary, borderColor: colors.hairlineStrong },
                            ]}
                            testID="mobile-canvas-public-link-password"
                            value={linkPassword}
                          />
                        ) : null}
                      </>
                    )}
                    <View style={styles.inlineRow}>
                      <ToolButton
                        disabled={publicLinkBusy}
                        label={MOBILE_COPY.canvasPublicLinkPublish}
                        onPress={() => void handleDecidePublicLink("approved")}
                        primary
                        testID="mobile-canvas-public-link-approve"
                      />
                      <ToolButton
                        disabled={publicLinkBusy}
                        label={MOBILE_COPY.canvasPublicLinkCancel}
                        onPress={() => void handleDecidePublicLink("denied")}
                        testID="mobile-canvas-public-link-deny"
                      />
                    </View>
                  </View>
                ) : null}

                {publicLinkNotice === undefined ? null : (
                  <Text
                    style={[styles.helperText, { color: colors.textSecondary }]}
                    testID="mobile-canvas-public-link-notice"
                  >
                    {tShared(publicLinkNotice)}
                  </Text>
                )}
              </View>
            )}
          </ListSection>
        </>
      )}
    </ScrollView>
  );
}

function CodeExcerptCard(props: {
  readonly code: string;
  readonly language?: string;
  readonly label?: string;
}) {
  const { colors } = useTheme();
  const tokens = useCodeHighlight(props.code, props.language);
  return (
    <View
      style={[
        styles.codeBox,
        { backgroundColor: colors.instrumentWell, borderColor: colors.hairlineStrong },
      ]}
    >
      {props.label === undefined ? null : (
        <Text style={[styles.meta, { color: colors.textSecondary }]}>{props.label}</Text>
      )}
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <HighlightedCode
          code={props.code}
          lines={tokens}
          selectable
          style={[styles.monoText, { color: colors.textPrimary }]}
        />
      </ScrollView>
    </View>
  );
}

function formatScalar(value: string | number | boolean | null): string {
  if (value === null) return "—";
  if (typeof value === "boolean") return value ? t("Yes") : t("No");
  return String(value);
}

/** A block, and under it the caption of a numbered figure or table. */
function CanvasBlockSummary(props: CanvasBlockSummaryProps) {
  const { colors } = useTheme();
  const figure = props.prose?.figures.get(String(props.block.blockId));
  const body = <CanvasBlockBody {...props} />;
  if (figure === undefined || props.prose === undefined) return body;
  const caption = canvasPlainReading(figure.caption, props.prose);
  return (
    <View style={styles.figure}>
      {body}
      <Text style={[styles.figureCaption, { color: colors.textSecondary }]}>
        <Text style={{ color: colors.textStrong, fontWeight: "600" }}>{figure.label}.</Text>{" "}
        {caption}
      </Text>
    </View>
  );
}

/** The document's footnotes, numbered across it, after its last block. */
function CanvasDocumentNotes(props: { readonly prose: CanvasDocumentProse | undefined }) {
  const { colors } = useTheme();
  const prose = props.prose;
  if (prose === undefined || prose.footnotes.notes.length === 0) return null;
  return (
    <View accessibilityLabel={t("Notes")} style={styles.notes}>
      <Text style={[styles.rowHeading, { color: colors.textStrong }]}>{t("Notes")}</Text>
      {prose.footnotes.notes.map((note) => (
        <Text key={note.number} style={[styles.noteText, { color: colors.textPrimary }]}>
          {`${String(note.number)}. ${canvasPlainProse(note.blockId, note.text, prose)}`}
        </Text>
      ))}
    </View>
  );
}

interface CanvasBlockSummaryProps {
  readonly block: CanvasBlock;
  /** The document's blocks, which a whiteboard's pictures name. */
  readonly blocks?: ReadonlyArray<CanvasBlock>;
  /** The document's figure numbers and footnotes, for prose and captions. */
  readonly prose?: CanvasDocumentProse;
  readonly canvasId: string;
  readonly versionId: string;
  readonly transport: MobileRemoteTransport;
  readonly origin?: string | undefined;
  readonly choiceAnswers: ReadonlyArray<CanvasChoiceAnswer>;
  readonly choiceSequence: number;
  readonly onChoiceAnswersSaved: (
    answers: ReadonlyArray<CanvasChoiceAnswer>,
    sequence: number,
  ) => void;
  readonly editable: boolean;
  readonly boardBusy: boolean;
  readonly onCommitBoard: (next: CanvasPlanBlock) => Promise<boolean>;
}

function CanvasBlockBody(props: CanvasBlockSummaryProps) {
  const { block, editable, boardBusy, onCommitBoard } = props;
  // Prose reads with its footnote calls as [n] and its references as their numbers.
  const proseText = (text: string): string =>
    props.prose === undefined ? text : canvasPlainProse(String(block.blockId), text, props.prose);
  const { colors } = useTheme();
  const toneColor = (tone: "neutral" | "info" | "success" | "warning" | "danger" | undefined) => {
    if (tone === "success") return colors.success;
    if (tone === "warning") return colors.warning;
    if (tone === "danger") return colors.danger;
    if (tone === "info") return colors.accent;
    return colors.textSecondary;
  };
  if (block.kind === "plan") {
    return (
      <View style={styles.blockCard}>
        <CanvasBoardEditor
          block={block}
          busy={boardBusy}
          editable={editable}
          onCommit={onCommitBoard}
        />
      </View>
    );
  }
  if (block.kind === "heading") {
    return <Text style={[styles.blockHeading, { color: colors.textStrong }]}>{block.text}</Text>;
  }
  if (block.kind === "rich-text") {
    return (
      <Text style={[styles.blockBody, { color: colors.textPrimary }]}>{proseText(block.text)}</Text>
    );
  }
  if (block.kind === "callout") {
    return (
      <View
        style={[styles.callout, { backgroundColor: colors.control, borderColor: colors.hairline }]}
      >
        {block.title === undefined ? null : (
          <Text style={[styles.rowHeading, { color: colors.textStrong }]}>{block.title}</Text>
        )}
        <Text style={[styles.blockBody, { color: colors.textPrimary }]}>
          {proseText(block.text)}
        </Text>
      </View>
    );
  }
  if (block.kind === "divider") {
    return <View style={[styles.divider, { backgroundColor: colors.hairline }]} />;
  }
  if (block.kind === "link") {
    return (
      <ListSection>
        <ListRow
          accessory="chevron"
          detail={block.href}
          icon="open-outline"
          label={block.label}
          last
          onPress={() =>
            Alert.alert(t("Open link?"), block.href, [
              { text: t("Cancel"), style: "cancel" },
              { text: t("Open"), onPress: () => void Linking.openURL(block.href) },
            ])
          }
        />
      </ListSection>
    );
  }
  if (block.kind === "citation") {
    return (
      <View
        style={[styles.callout, { backgroundColor: colors.surface, borderColor: colors.hairline }]}
      >
        <Text style={[styles.rowHeading, { color: colors.textSecondary }]}>{block.label}</Text>
        {block.quote === undefined ? null : (
          <Text style={[styles.blockBody, { color: colors.textPrimary }]}>"{block.quote}"</Text>
        )}
      </View>
    );
  }
  if (block.kind === "status") {
    return (
      <ListSection>
        <ListRow label={block.label} last value={block.value} valueTone={toneColor(block.tone)} />
      </ListSection>
    );
  }
  if (block.kind === "progress") {
    const pct = Math.round(Math.max(0, Math.min(1, block.value)) * 100);
    return (
      <View style={styles.progressWrap}>
        <View style={styles.progressHead}>
          <Text style={[styles.rowHeading, { color: colors.textPrimary }]}>{block.label}</Text>
          <Text style={[styles.meta, { color: colors.textSecondary }]}>{String(pct)}%</Text>
        </View>
        <View style={[styles.progressTrack, { backgroundColor: colors.control }]}>
          <View
            style={[
              styles.progressFill,
              { width: `${String(pct)}%`, backgroundColor: colors.accent },
            ]}
          />
        </View>
        {block.detail === undefined ? null : (
          <Text style={[styles.meta, { color: colors.textSecondary }]}>{block.detail}</Text>
        )}
      </View>
    );
  }
  if (block.kind === "key-value") {
    return (
      <ListSection>
        {block.entries.map((entry, index) => (
          <ListRow
            key={`${entry.key}-${String(index)}`}
            label={entry.key}
            last={index === block.entries.length - 1}
            value={formatScalar(entry.value)}
          />
        ))}
      </ListSection>
    );
  }
  if (block.kind === "summary") {
    return (
      <ListSection title={block.title}>
        {block.items.map((item, index) => (
          <ListRow
            key={`${item.label}-${String(index)}`}
            label={item.label}
            last={index === block.items.length - 1}
            {...(item.value === undefined ? {} : { value: formatScalar(item.value) })}
            {...(item.status === undefined ? {} : { valueTone: toneColor(item.status) })}
          />
        ))}
      </ListSection>
    );
  }
  if (block.kind === "timeline") {
    return (
      <ListSection title={t("Timeline")}>
        {block.items.map((item, index) => (
          <ListRow
            detail={item.detail ?? item.startAt}
            icon="time-outline"
            key={String(item.itemId)}
            label={item.title}
            last={index === block.items.length - 1}
            {...(item.status === undefined ? {} : { iconTone: toneColor(item.status) })}
          />
        ))}
      </ListSection>
    );
  }
  if (block.kind === "code-excerpt") {
    const range =
      block.startLine === undefined
        ? String(block.language)
        : `${String(block.language)} · L${String(block.startLine)}${
            block.endLine === undefined ? "" : `–${String(block.endLine)}`
          }`;
    return <CodeExcerptCard code={block.code} label={range} language={String(block.language)} />;
  }
  if (block.kind === "pseudocode") {
    return <CodeExcerptCard code={block.code} label={t("Pseudocode")} />;
  }
  if (block.kind === "diff") {
    return (
      <View
        style={[
          styles.codeBox,
          { backgroundColor: colors.instrumentWell, borderColor: colors.hairlineStrong },
        ]}
      >
        {block.hunks.map((hunk, hunkIdx) => (
          <View key={`${hunk.header}-${String(hunkIdx)}`} style={styles.diffHunk}>
            <Text style={[styles.monoText, { color: colors.textSecondary }]}>{hunk.header}</Text>
            {hunk.lines.map((line, lineIdx) => (
              <Text
                key={String(lineIdx)}
                style={[
                  styles.monoText,
                  {
                    color:
                      line.kind === "add"
                        ? colors.success
                        : line.kind === "remove"
                          ? colors.danger
                          : colors.textPrimary,
                  },
                ]}
              >
                {line.kind === "add" ? "+" : line.kind === "remove" ? "-" : " "}
                {line.text}
              </Text>
            ))}
          </View>
        ))}
      </View>
    );
  }
  if (block.kind === "choice") {
    return (
      <InlineChoiceQuickReply
        block={block}
        canMutate={editable}
        canvasId={props.canvasId}
        existingAnswers={props.choiceAnswers}
        expectedSequence={props.choiceSequence}
        onAnswersSaved={props.onChoiceAnswersSaved}
        transport={props.transport}
      />
    );
  }
  if (block.kind === "map") {
    const headerTitle = block.title ?? t("Map");
    const coords =
      block.center === undefined
        ? undefined
        : `${block.center.lat.toFixed(4)}, ${block.center.lng.toFixed(4)}${
            block.zoom === undefined ? "" : t` · zoom ${String(block.zoom)}`
          }`;
    return (
      <ListSection title={headerTitle}>
        {block.subtitle === undefined ? null : (
          <ListNote
            last={block.markers.length === 0 && coords === undefined}
            text={block.subtitle}
            tone={colors.textSecondary}
          />
        )}
        {coords === undefined ? null : (
          <ListRow
            icon="globe-outline"
            label={t("Center")}
            last={block.markers.length === 0 && (block.routes?.length ?? 0) === 0}
            value={coords}
          />
        )}
        {block.markers.map((marker, index) => (
          <ListRow
            detail={marker.note ?? `${marker.lat.toFixed(4)}, ${marker.lng.toFixed(4)}`}
            icon="pin-outline"
            key={String(marker.markerId)}
            label={marker.label}
            last={index === block.markers.length - 1 && (block.routes?.length ?? 0) === 0}
          />
        ))}
        {(block.routes ?? []).map((route, index, arr) => (
          <ListRow
            detail={[route.distanceLabel, route.durationLabel].filter(Boolean).join(" · ")}
            icon="arrow-forward"
            key={String(route.routeId)}
            label={route.label ?? t`Route ${String(index + 1)}`}
            last={index === arr.length - 1}
          />
        ))}
      </ListSection>
    );
  }
  if (block.kind === "whiteboard") {
    return (
      <CanvasWhiteboardView
        block={block}
        pictures={(imageBlockId) =>
          props.blocks
            ?.filter((candidate) => candidate.kind === "image")
            .find((candidate) => String(candidate.blockId) === imageBlockId)?.alt
        }
      />
    );
  }
  if (block.kind === "image") {
    return (
      <ListSection title={block.title ?? t("Image")}>
        <ListRow detail={block.caption ?? block.alt} icon="image-outline" label={block.alt} last />
      </ListSection>
    );
  }
  if (block.kind === "design") {
    return (
      <View style={styles.designWrap}>
        <ListSection title={block.title}>
          {block.frames.map((frame, index) => (
            <ListRow
              detail={block.runsScript === true ? t("Interactive prototype") : t("Design frame")}
              icon="layers-outline"
              key={String(frame.frameId)}
              label={frame.title}
              last={index === block.frames.length - 1}
            />
          ))}
        </ListSection>
        <InlineCanvasBlock
          block={block}
          canvasId={props.canvasId}
          origin={props.origin}
          transport={props.transport}
          versionId={props.versionId}
        />
      </View>
    );
  }
  if (block.kind === "metric") {
    return (
      <ListSection>
        <ListRow
          label={block.label}
          last
          value={
            block.unit === undefined
              ? formatScalar(block.value)
              : `${formatScalar(block.value)} ${block.unit}`
          }
        />
      </ListSection>
    );
  }
  if (block.kind === "table") {
    const previewRows = block.rows.slice(0, 25);
    return (
      <ListSection title={t`Table (${String(block.rows.length)} rows)`}>
        <ListNote
          last={previewRows.length === 0}
          text={block.columns.map((col) => col.label).join(" · ")}
          tone={colors.textSecondary}
        />
        {previewRows.map((row, index) => {
          const cells = canvasTableRowCells(row);
          const firstCell =
            cells[0] === undefined ? t`Row ${String(index + 1)}` : formatScalar(cells[0]);
          const rest = cells.slice(1).map(formatScalar).join(" · ");
          return (
            <ListRow
              {...(rest.length > 0 ? { detail: rest } : {})}
              key={String(index)}
              label={firstCell}
              last={index === previewRows.length - 1 && block.rows.length <= previewRows.length}
            />
          );
        })}
        {block.rows.length > previewRows.length ? (
          <ListNote
            last
            text={t`+${String(block.rows.length - previewRows.length)} more rows`}
            tone={colors.textSecondary}
          />
        ) : null}
      </ListSection>
    );
  }
  if (block.kind === "diagram") {
    return (
      <ListSection title={t("Diagram")}>
        <ListNote
          last
          text={t`${block.nodes.length} nodes · ${block.edges.length} edges`}
          tone={colors.textSecondary}
        />
      </ListSection>
    );
  }
  if (block.kind === "chart") {
    return (
      <ListSection title={block.title ?? t("Chart")}>
        <ListNote last text={t`Chart (${block.chartType})`} tone={colors.textSecondary} />
      </ListSection>
    );
  }
  if (block.kind === "deck") {
    return (
      <CanvasDeckView
        blocks={props.blocks ?? []}
        canvasId={props.canvasId}
        deck={block}
        renderBlock={(slideBlock) => (
          <CanvasBlockBody {...props} block={slideBlock} editable={false} />
        )}
        transport={props.transport}
        versionId={props.versionId}
      />
    );
  }
  return (
    <ListSection title={block.kind.replace(/-/g, " ")}>
      <ListNote
        last
        text={t("Open this artifact on desktop to inspect this block in full.")}
        tone={colors.textSecondary}
      />
    </ListSection>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: space.xl, gap: space.sm },
  backRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  backLabel: { fontSize: typography.body.fontSize, fontWeight: "500" },
  spinner: { marginVertical: space.lg },
  headerBlock: { paddingHorizontal: space.md, gap: space.xs },
  title: {
    fontSize: typography.large.fontSize,
    fontWeight: "600",
  },
  meta: { fontSize: typography.caption.fontSize },
  headerActions: { flexDirection: "row", flexWrap: "wrap", gap: space.xs, paddingTop: space.xs },
  notice: { fontSize: typography.caption.fontSize },
  blocks: { gap: space.sm },
  // A look paints its ground behind the blocks, a container's corners round.
  lookBlocks: { padding: space.sm, borderRadius: radii.md },
  blockCard: { paddingHorizontal: space.md },
  figure: { gap: space.xs },
  figureCaption: {
    paddingHorizontal: space.md,
    fontSize: typography.caption.fontSize,
  },
  notes: { gap: space.xs, paddingHorizontal: space.md },
  noteText: { fontSize: typography.caption.fontSize },
  blockHeading: {
    paddingHorizontal: space.md,
    fontSize: typography.title.fontSize,
    fontWeight: typography.title.fontWeight,
  },
  blockBody: {
    paddingHorizontal: space.md,
    fontSize: typography.body.fontSize,
    lineHeight: typography.body.lineHeight,
  },
  callout: {
    marginHorizontal: space.md,
    padding: space.sm,
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  paddedSection: { padding: space.md, gap: space.sm },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  rowHeading: { fontSize: typography.body.fontSize, fontWeight: "600" },
  helperText: { fontSize: typography.detail.fontSize, lineHeight: 20 },
  tagRow: { flexDirection: "row", flexWrap: "wrap", gap: space.xs },
  tagPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.pill,
    paddingHorizontal: space.sm,
    paddingVertical: 5,
  },
  tagText: { fontSize: typography.caption.fontSize, fontWeight: "500" },
  inlineRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.xs },
  flexInput: { flex: 1 },
  input: {
    minHeight: 40,
    paddingHorizontal: space.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    fontSize: typography.detail.fontSize,
  },
  shareCard: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    padding: space.sm,
    gap: space.xs,
  },
  shareUrl: { fontSize: typography.detail.fontSize, fontWeight: "500" },
  approvalBox: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    padding: space.sm,
    gap: space.sm,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: space.md,
    marginVertical: space.xs,
  },
  progressWrap: {
    paddingHorizontal: space.md,
    gap: space.xs,
  },
  progressHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  progressTrack: {
    height: 6,
    borderRadius: radii.pill,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: radii.pill,
  },
  codeBox: {
    marginHorizontal: space.md,
    padding: space.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    gap: space.xs,
  },
  monoText: {
    fontFamily: typography.mono.fontFamily,
    fontSize: typography.meta.fontSize,
    lineHeight: 18,
  },
  diffHunk: {
    gap: 2,
  },
  designWrap: {
    gap: space.xs,
  },
});
