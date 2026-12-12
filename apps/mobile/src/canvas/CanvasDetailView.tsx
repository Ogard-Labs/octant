import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import {
  changeMobileCanvasTag,
  decideMobileCanvasExport,
  listMobileArtifactLibrary,
  listMobileCanvasPublicShares,
  loadMobileCanvas,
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
  decodeCanvasExportPrepareRequest,
  decodeCanvasId,
  decodeUtcTimestamp,
  type CanvasBlock,
  type CanvasExportApprovalCard,
  type CanvasPlanBlock,
  type CanvasVersion,
} from "@octant/contracts";
import type {
  CanvasPublicShareList,
  CanvasPublicShareRecord,
} from "@octant/contracts/canvas-public-share";
import { decodeCanvasTagCommand } from "@octant/contracts/canvas-tags";
import { radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { ToolButton } from "../ui/ToolButton";
import { Icon } from "../ui/Icon";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { Text, TextInput } from "../ui/Text";
import {
  buildBoardDocumentReviseCommand,
  canMutateCanvasOnPhone,
  canvasHasRunningDesign,
} from "./canvasBoardEdits";
import { CanvasBoardEditor } from "./CanvasBoardEditor";
import { copyCanvasSnapshot } from "./canvasSnapshot";

export interface CanvasDetailViewProps {
  readonly transport: MobileRemoteTransport;
  readonly canvasId: string;
  readonly initialTitle?: string | undefined;
  readonly initialTags?: ReadonlyArray<string> | undefined;
  readonly actsAsHostPerson: boolean;
  readonly watchingOnly: boolean;
  readonly stale: boolean;
  readonly onBack?: (() => void) | undefined;
  readonly onTagsChanged?: ((canvasId: string, tags: ReadonlyArray<string>) => void) | undefined;
  readonly copyText?: ((text: string) => Promise<void>) | undefined;
}

const LINK_EXPIRY_DAYS: ReadonlyArray<number> = [1, 7, 30, 90, 365];
const NEVER_EXPIRES = "never";

const SHARE_STATUS_LABEL: Readonly<Record<CanvasPublicShareRecord["status"], string>> = {
  active: "Active",
  expired: "Expired",
  revoking: "Revoking",
  revoked: "Revoked",
};

function expiryChoices(defaultDays: number): ReadonlyArray<number> {
  return LINK_EXPIRY_DAYS.includes(defaultDays)
    ? LINK_EXPIRY_DAYS
    : [...LINK_EXPIRY_DAYS, defaultDays].sort((a, b) => a - b);
}

function expiryLabel(days: number): string {
  return days === 1 ? "1 day" : `${days} days`;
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
      setPublicSharesError("Public links could not be read from this computer.");
    }
  }, [canvasId, transport]);

  const reloadCanvas = useCallback(async () => {
    const outcome = await loadMobileCanvas(transport, canvasId);
    if (outcome.kind === "ready") {
      setVersion(outcome.version);
      setLoadError(undefined);
      return outcome.version;
    }
    setLoadError(
      outcome.kind === "unavailable" ? outcome.reason : "This Canvas is not available here.",
    );
    return undefined;
  }, [canvasId, transport]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(undefined);
    setNotice(undefined);
    setApprovalCard(undefined);
    setConfirmingRevokeId(undefined);
    void (async () => {
      try {
        const loaded = await reloadCanvas();
        if (!active) return;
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
        if (active) setLoadError("Could not load this Canvas from the host.");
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
      setNotice("Could not save board change on the host.");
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
      setTagError("Tags use letters, numbers, and hyphens.");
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
      setTagError("Could not update tag on this computer.");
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
      setPublicLinkNotice("Could not prepare public link.");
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
        `A password needs at least ${CANVAS_EXPORT_LINK_PASSWORD_MIN_CHARS} characters.`,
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
          receiptLocation === undefined ? "Public link published." : `Published ${receiptLocation}`,
        );
        await loadShares();
      } else if (result.kind === "unrecorded") {
        setPublicLinkNotice(result.message);
        await loadShares();
      } else {
        setPublicLinkNotice(result.message);
      }
    } catch {
      setPublicLinkNotice("Could not publish public link.");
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
      setPublicLinkNotice("The link could not be revoked.");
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
      setNetworkMessage("Could not update Canvas network access.");
    } finally {
      setNetworkBusy(false);
    }
  };

  const title = formatScreenshotSafeLabel(
    version?.definition.title ?? props.initialTitle ?? "Canvas",
  );
  const hasRunningDesign = version !== undefined && canvasHasRunningDesign(version);
  const hasActiveShare = publicShares?.shares.some((share) => share.status === "active") === true;
  const publicLinksConfigured =
    publicShares !== undefined && publicShares.enabled && publicShares.serviceUrl !== "";

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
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
          <ListNote last text={loadError ?? "This Canvas is unavailable."} tone={colors.danger} />
        </ListSection>
      ) : (
        <>
          <View style={styles.headerBlock}>
            <Text style={[styles.title, { color: colors.textStrong }]} testID="mobile-canvas-title">
              {title}
            </Text>
            <Text style={[styles.meta, { color: colors.textTertiary }]}>
              Version {version.sequence}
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
                {notice}
              </Text>
            )}
          </View>

          <View style={styles.blocks}>
            {version.definition.blocks.map((block) => (
              <CanvasBlockSummary
                block={block}
                boardBusy={boardBusy}
                editable={canMutate}
                key={String(block.blockId)}
                onCommitBoard={handleCommitBoard}
              />
            ))}
          </View>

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
                  <Switch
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
                    {networkMessage}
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
                          accessibilityLabel={`Remove tag ${tag}`}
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
                  {tagError}
                </Text>
              )}
            </View>
          </ListSection>

          <ListSection
            testID="mobile-canvas-public-links-section"
            title={MOBILE_COPY.canvasPublicLinksTitle}
          >
            {publicSharesError !== undefined ? (
              <ListNote last text={publicSharesError} tone={colors.textSecondary} />
            ) : publicShares === undefined ? (
              <ListNote last text="Reading public links…" tone={colors.textSecondary} />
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
                              ? "Never expires"
                              : `Expires ${share.expiresAt.slice(0, 10)}`,
                            share.passwordProtected ? "Password" : undefined,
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
                    <Text style={[styles.helperText, { color: colors.textSecondary }]}>
                      Review before publishing to {publicShares.serviceUrl}.
                    </Text>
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
                              Never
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
                    {publicLinkNotice}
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

function CanvasBlockSummary(props: {
  readonly block: CanvasBlock;
  readonly editable: boolean;
  readonly boardBusy: boolean;
  readonly onCommitBoard: (next: CanvasPlanBlock) => Promise<boolean>;
}) {
  const { block, editable, boardBusy, onCommitBoard } = props;
  const { colors } = useTheme();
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
    return <Text style={[styles.blockBody, { color: colors.textPrimary }]}>{block.text}</Text>;
  }
  if (block.kind === "callout") {
    return (
      <View
        style={[styles.callout, { backgroundColor: colors.control, borderColor: colors.hairline }]}
      >
        {block.title === undefined ? null : (
          <Text style={[styles.rowHeading, { color: colors.textStrong }]}>{block.title}</Text>
        )}
        <Text style={[styles.blockBody, { color: colors.textPrimary }]}>{block.text}</Text>
      </View>
    );
  }
  if (block.kind === "design") {
    return (
      <ListSection title={block.title}>
        {block.frames.map((frame, index) => (
          <ListRow
            detail={block.runsScript === true ? "Interactive prototype" : "Design frame"}
            icon="layers-outline"
            key={String(frame.frameId)}
            label={frame.title}
            last={index === block.frames.length - 1}
          />
        ))}
      </ListSection>
    );
  }
  if (block.kind === "metric") {
    return (
      <ListSection>
        <ListRow
          label={block.label}
          last
          value={
            block.unit === undefined ? String(block.value) : `${String(block.value)} ${block.unit}`
          }
        />
      </ListSection>
    );
  }
  if (block.kind === "table") {
    return (
      <ListSection title="Table">
        <ListNote
          last
          text={`${block.columns.map((col) => col.label).join(" · ")} (${block.rows.length} rows)`}
          tone={colors.textSecondary}
        />
      </ListSection>
    );
  }
  if (block.kind === "diagram") {
    return (
      <ListSection title="Diagram">
        <ListNote
          last
          text={`${block.nodes.length} nodes · ${block.edges.length} edges`}
          tone={colors.textSecondary}
        />
      </ListSection>
    );
  }
  if (block.kind === "chart") {
    return (
      <ListSection title={block.title ?? "Chart"}>
        <ListNote last text={`Chart (${block.chartType})`} tone={colors.textSecondary} />
      </ListSection>
    );
  }
  return null;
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
  blockCard: { paddingHorizontal: space.md },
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
});
