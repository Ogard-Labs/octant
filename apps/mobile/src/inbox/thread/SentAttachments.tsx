import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useCallback, useMemo, useRef, useState } from "react";
import { Alert, Image, Pressable, StyleSheet, View } from "react-native";
import {
  loadMobileSentAttachmentPreview,
  type MobileAttachmentPictureTarget,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { radii, space, typography, useTheme } from "../../../design-system";
import { MOBILE_COPY } from "../../copy";
import {
  handleFilePreviewRead,
  type ImagePreviewModalState,
} from "../../surfaces/presentFilePreview";
import { FileMark } from "../../ui/FileMark";
import { Icon } from "../../ui/Icon";
import { Text } from "../../ui/Text";
import { ImagePreviewModal } from "../../ui/ImagePreviewModal";
import { useWhileHere } from "../../ui/useWhileHere";
import { attachmentHasPicture, useAttachmentPicture } from "./attachmentPictures";
import { tShared } from "../../language/translate";

/** What a thread recorded for a file sent with a message, in any mode. */
export interface SentAttachment {
  readonly id: string;
  readonly displayName: string;
  readonly mediaType: string;
  readonly byteLength: number;
  readonly digest: string;
}

/** Where a thread's attachments are read: its computer, its mode, and the thread. */
export interface SentAttachmentSource {
  readonly transport: MobileRemoteTransport | undefined;
  readonly mode: MobileAttachmentPictureTarget["mode"];
  readonly threadId: string;
}

/** The side of a transcript picture, in points: about a third of a phone's width. */
const PICTURE_SIDE = 112;

/**
 * What was sent with a message: a picture for an image its computer can make
 * one of, and the file's name for anything else. A picture is a square the
 * same size whether or not it has arrived, so a transcript does not move as
 * they come in. A tap opens it larger. A row once showed only names, and a
 * screenshot sent from the phone could not be told from the one before it
 * (maintainer request, 2026-11-30).
 */
export function SentAttachments(props: {
  readonly attachments: ReadonlyArray<SentAttachment>;
  /** Under the person's own message, which sits at the trailing edge. */
  readonly user: boolean;
  /** Absent where the thread's computer cannot be asked: every file shows its name. */
  readonly source: SentAttachmentSource | undefined;
}) {
  const { colors } = useTheme();
  const whileHere = useWhileHere();
  const [opened, setOpened] = useState<SentAttachment | undefined>(undefined);
  const [previewImage, setPreviewImage] = useState<ImagePreviewModalState | undefined>(undefined);
  const openingFileRef = useRef(false);
  const openFile = useCallback(
    async (attachment: SentAttachment) => {
      const current = props.source;
      if (current?.transport === undefined || openingFileRef.current) return;
      openingFileRef.current = true;
      try {
        const read = await loadMobileSentAttachmentPreview({
          transport: current.transport,
          mode: current.mode,
          threadId: current.threadId,
          attachmentId: attachment.id,
          displayName: attachment.displayName,
          mediaType: attachment.mediaType,
          byteLength: attachment.byteLength,
          digest: attachment.digest,
        });
        await handleFilePreviewRead(read, {
          onImage: (shown) => whileHere(() => setPreviewImage(shown))(),
          onError: (message) =>
            whileHere(() => Alert.alert(attachment.displayName, tShared(message)))(),
        });
      } finally {
        openingFileRef.current = false;
      }
    },
    [props.source, whileHere],
  );
  const styles = useMemo(
    () =>
      StyleSheet.create({
        row: { flexDirection: "row", flexWrap: "wrap", gap: space.xs },
        rowUser: { justifyContent: "flex-end", marginTop: -2 },
        chip: {
          flexDirection: "row",
          alignItems: "center",
          gap: 5,
          maxWidth: "84%",
          minHeight: 26,
          paddingHorizontal: 9,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.edge,
          backgroundColor: colors.glassFillThin,
        },
        chipLabel: {
          flexShrink: 1,
          color: colors.textSecondary,
          fontSize: typography.meta.fontSize,
        },
        picture: {
          width: PICTURE_SIDE,
          height: PICTURE_SIDE,
          borderRadius: radii.md,
          overflow: "hidden",
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.edge,
          backgroundColor: colors.glassFillThin,
          alignItems: "center",
          justifyContent: "center",
        },
        image: { width: PICTURE_SIDE, height: PICTURE_SIDE },
        pressed: { opacity: 0.7 },
      }),
    [colors],
  );
  if (props.attachments.length === 0) return null;
  const { source } = props;
  const targetOf = (attachment: SentAttachment): MobileAttachmentPictureTarget | undefined =>
    source === undefined || !attachmentHasPicture(attachment.mediaType)
      ? undefined
      : {
          mode: source.mode,
          threadId: source.threadId,
          attachmentId: attachment.id,
          mediaType: attachment.mediaType,
          byteLength: attachment.byteLength,
          digest: attachment.digest,
        };
  return (
    <View style={[styles.row, props.user ? styles.rowUser : null]}>
      {props.attachments.map((attachment) => (
        <SentAttachmentTile
          attachment={attachment}
          key={attachment.id}
          onOpen={() => setOpened(attachment)}
          onOpenFile={
            source?.transport !== undefined && source.mode !== THREAD_ROUTE.checkout
              ? () => void openFile(attachment)
              : undefined
          }
          styles={styles}
          target={targetOf(attachment)}
          tint={colors.textTertiary}
          transport={source?.transport}
        />
      ))}
      <OpenedPicture
        attachment={opened}
        onClose={() => setOpened(undefined)}
        target={opened === undefined ? undefined : targetOf(opened)}
        transport={source?.transport}
      />
      <ImagePreviewModal
        onClose={() => setPreviewImage(undefined)}
        title={previewImage?.title ?? ""}
        uri={previewImage?.uri}
        visible={previewImage !== undefined}
      />
    </View>
  );
}

function SentAttachmentTile(props: {
  readonly attachment: SentAttachment;
  readonly target: MobileAttachmentPictureTarget | undefined;
  readonly transport: MobileRemoteTransport | undefined;
  readonly onOpen: () => void;
  readonly onOpenFile?: (() => void) | undefined;
  readonly tint: string;
  readonly styles: {
    readonly chip: object;
    readonly chipLabel: object;
    readonly picture: object;
    readonly image: object;
    readonly pressed: object;
  };
}) {
  const { attachment, styles } = props;
  const picture = useAttachmentPicture(props.transport, props.target, "small");
  if (picture.kind === "none") {
    const content = (
      <>
        <FileMark
          ink={props.tint}
          mediaType={attachment.mediaType}
          path={attachment.displayName}
          size={13}
        />
        <Text numberOfLines={1} style={styles.chipLabel}>
          {attachment.displayName}
        </Text>
      </>
    );
    if (props.onOpenFile !== undefined) {
      return (
        <Pressable
          accessibilityLabel={MOBILE_COPY.attachmentPreview(attachment.displayName)}
          accessibilityRole="button"
          onPress={props.onOpenFile}
          style={({ pressed }) => [styles.chip, pressed ? styles.pressed : null]}
          testID={`mobile-attachment-${attachment.id}`}
        >
          {content}
        </Pressable>
      );
    }
    return (
      <View
        accessibilityLabel={`${MOBILE_COPY.attachmentLabel}: ${attachment.displayName}`}
        style={styles.chip}
        testID={`mobile-attachment-${attachment.id}`}
      >
        {content}
      </View>
    );
  }
  if (picture.kind === "waiting") {
    return (
      <View
        accessibilityLabel={`${MOBILE_COPY.attachmentLabel}: ${attachment.displayName}`}
        style={styles.picture}
        testID={`mobile-attachment-waiting-${attachment.id}`}
      >
        <Icon color={props.tint} name="image-outline" size={20} />
      </View>
    );
  }
  return (
    <Pressable
      accessibilityLabel={MOBILE_COPY.attachmentPreview(attachment.displayName)}
      accessibilityRole="imagebutton"
      onPress={props.onOpen}
      style={({ pressed }) => [styles.picture, pressed ? styles.pressed : null]}
      testID={`mobile-attachment-picture-${attachment.id}`}
    >
      <Image resizeMode="cover" source={{ uri: picture.uri }} style={styles.image} />
    </Pressable>
  );
}

/**
 * The picture a tap opened. It shows the small one at once and the large one
 * when it arrives, which is asked for only now.
 */
function OpenedPicture(props: {
  readonly attachment: SentAttachment | undefined;
  readonly target: MobileAttachmentPictureTarget | undefined;
  readonly transport: MobileRemoteTransport | undefined;
  readonly onClose: () => void;
}) {
  const open = props.attachment !== undefined;
  const small = useAttachmentPicture(props.transport, props.target, "small", open);
  const large = useAttachmentPicture(props.transport, props.target, "large", open);
  const shown = large.kind === "picture" ? large : small.kind === "picture" ? small : undefined;
  return (
    <ImagePreviewModal
      onClose={props.onClose}
      title={props.attachment?.displayName ?? ""}
      uri={shown?.uri}
      visible={open}
    />
  );
}
