import { useEffect, useRef, useState } from "react";
import { Alert, Pressable, View } from "react-native";
import { mobileModeAttachmentOffer, type MobileAttachmentSource } from "@octant/client-runtime";
import { space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { defaultAttachmentName } from "../inbox/thread/imageBytes";
import { t } from "../language/translate";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { Icon } from "../ui/Icon";
import { Text } from "../ui/Text";
import { useWhileHere } from "../ui/useWhileHere";
import type { WaitingFile, WaitingMessage } from "./outbox";
import type { OutboxApi } from "./OutboxContext";

/** The picker replaces one file without taking the message out of its queue. */
export function RepairWaitingFiles(props: {
  readonly message: WaitingMessage;
  readonly onRepair: OutboxApi["repairFile"];
}) {
  const { colors } = useTheme();
  const { message, onRepair } = props;
  const whileHere = useWhileHere();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  const change = async (file: WaitingFile, source?: MobileAttachmentSource) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      if (!source) {
        setError(await onRepair(message, file, undefined));
        return;
      }
      const { pickAttachment, discardPickedCopy } = await import("../inbox/thread/pickAttachment");
      if (!active.current) return;
      const offer = mobileModeAttachmentOffer(message.mode);
      const picked = await pickAttachment(source, offer.mediaTypes);
      if (picked.status === "canceled") return;
      if (picked.status === "denied") return setError(MOBILE_COPY.attachLibraryDenied);
      if (picked.status === "unsupported") return setError(MOBILE_COPY.attachUnsupported);
      try {
        if (!active.current) return;
        setError(
          await onRepair(message, file, {
            displayName:
              picked.fileName ??
              defaultAttachmentName(picked.mediaType, globalThis.crypto.randomUUID()),
            mediaType: picked.mediaType,
            copy: { uri: picked.uri },
          }),
        );
      } finally {
        discardPickedCopy(picked.uri);
      }
    } catch {
      setError(MOBILE_COPY.attachFailed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View>
      {message.files?.map((file) => {
        const name = formatScreenshotSafeLabel(file.displayName);
        const replace = () =>
          Alert.alert(t`Replace ${name}`, undefined, [
            {
              text: MOBILE_COPY.attachFromFiles,
              onPress: whileHere(() => void change(file, "file")),
            },
            {
              text: MOBILE_COPY.attachFromLibrary,
              onPress: whileHere(() => void change(file, "library")),
            },
            { text: t("Cancel"), style: "cancel" },
          ]);
        const remove = () =>
          Alert.alert(
            t`Remove ${name}?`,
            t("The message stays in the Outbox until you send it again."),
            [
              { text: t("Cancel"), style: "cancel" },
              {
                text: t("Remove"),
                style: "destructive",
                onPress: whileHere(() => void change(file)),
              },
            ],
          );
        return (
          <View
            key={file.id}
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              columnGap: space.md,
            }}
          >
            <View
              style={{
                flex: 1,
                minWidth: 96,
                gap: space.xs,
                flexDirection: "row",
                alignItems: "center",
              }}
            >
              <Icon
                color={colors.textSecondary}
                name={file.mediaType.startsWith("image/") ? "image-outline" : "document-outline"}
                size={16}
              />
              <Text
                numberOfLines={2}
                style={{ ...typography.meta, color: colors.textSecondary, flexShrink: 1 }}
              >
                {name}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t`Replace ${name}`}
              disabled={busy}
              onPress={replace}
              style={{ minHeight: 48, justifyContent: "center" }}
              testID={`mobile-outbox-replace-${file.id}`}
            >
              <Text style={{ ...typography.meta, color: colors.accent }}>{t("Replace")}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={MOBILE_COPY.attachRemove(name)}
              disabled={busy}
              onPress={remove}
              style={{ minHeight: 48, justifyContent: "center" }}
              testID={`mobile-outbox-remove-${file.id}`}
            >
              <Text style={{ ...typography.meta, color: colors.danger }}>{t("Remove")}</Text>
            </Pressable>
          </View>
        );
      })}
      {error ? (
        <Text accessibilityLiveRegion="polite" style={{ ...typography.meta, color: colors.danger }}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}
