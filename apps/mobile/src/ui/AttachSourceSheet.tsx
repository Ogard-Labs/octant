import { useMemo, useRef } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Text";
import { Icon } from "./Icon";
import type { MobileIconName } from "./symbols";
import type { MobileAttachmentSource } from "@octant/client-runtime";
import { t } from "../language/translate";
import { MOBILE_COPY } from "../copy";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { radii, useTheme } from "../../design-system";
import { BottomSheet } from "./BottomSheet";

export interface AttachSourceSheetProps {
  readonly visible: boolean;
  /** Only the sources this thread's mode and model take; the host decides the rest. */
  readonly sources: ReadonlyArray<MobileAttachmentSource>;
  readonly onClose: () => void;
  readonly onInsert?: (() => void) | undefined;
  readonly onSelect: (source: MobileAttachmentSource) => void;
  /** Where the file goes, when that is not straight to the computer. */
  readonly help?: string | undefined;
  /** Optional explicit clipboard image paste, offered only when images are accepted. */
  readonly onPasteImage?: (() => void) | undefined;
  /** Copies the message as a link that opens it as a draft; off while there is no message. */
  readonly promptLink?: { readonly disabled: boolean; readonly onCopy: () => void } | undefined;
}

const SOURCE_PRESENTATION: Readonly<
  Record<MobileAttachmentSource, { readonly label: string; readonly icon: MobileIconName }>
> = {
  camera: { label: MOBILE_COPY.attachFromCamera, icon: "camera-outline" },
  library: { label: MOBILE_COPY.attachFromLibrary, icon: "image-outline" },
  file: { label: MOBILE_COPY.attachFromFiles, icon: "document-outline" },
};

export function AttachSourceSheet(props: AttachSourceSheetProps) {
  const { colors } = useTheme();
  const { promptLink } = props;
  const takesFiles = props.sources.length > 0;
  // The camera or picker opens once this sheet has gone, and a notice shows then.
  const chosen = useRef<
    MobileAttachmentSource | "clipboard" | "prompt-link" | "insert" | undefined
  >(undefined);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        help: {
          color: colors.textSecondary,
          fontSize: mobileTypography.caption.fontSize,
          lineHeight: 18,
          paddingHorizontal: mobileSpacing.md,
          paddingBottom: mobileSpacing.sm,
        },
        row: {
          flexDirection: "row",
          alignItems: "center",
          gap: mobileSpacing.md,
          marginHorizontal: mobileSpacing.sm,
          paddingHorizontal: mobileSpacing.md,
          paddingVertical: mobileSpacing.md,
          borderRadius: radii.md,
        },
        icon: {
          width: 34,
          height: 34,
          borderRadius: radii.pill,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: colors.glassFillThin,
        },
        disabled: { opacity: 0.45 },
        label: {
          color: colors.textPrimary,
          fontSize: mobileTypography.body.fontSize,
          fontWeight: "500",
        },
      }),
    [colors],
  );

  return (
    <BottomSheet
      onClose={props.onClose}
      onGone={() => {
        const source = chosen.current;
        chosen.current = undefined;
        if (source === "clipboard") props.onPasteImage?.();
        else if (source === "insert") props.onInsert?.();
        else if (source === "prompt-link") promptLink?.onCopy();
        else if (source !== undefined) props.onSelect(source);
      }}
      size="fitted"
      testID="mobile-attach-sheet"
      title={takesFiles ? MOBILE_COPY.attachSheetTitle : MOBILE_COPY.screenMoreActions}
      visible={props.visible}
    >
      {takesFiles ? (
        <Text style={styles.help}>{props.help ?? MOBILE_COPY.attachSheetHelp}</Text>
      ) : null}
      {props.sources.map((source) => {
        const presentation = SOURCE_PRESENTATION[source];
        return (
          <Pressable
            accessibilityRole="button"
            key={source}
            onPress={() => {
              chosen.current = source;
              props.onClose();
            }}
            style={styles.row}
            testID={`mobile-attach-${source}`}
          >
            <View style={styles.icon}>
              <Icon color={colors.textPrimary} name={presentation.icon} size={18} />
            </View>
            <Text style={styles.label}>{presentation.label}</Text>
          </Pressable>
        );
      })}
      {props.onPasteImage !== undefined && props.sources.includes("library") ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            chosen.current = "clipboard";
            props.onClose();
          }}
          style={styles.row}
          testID="mobile-attach-clipboard"
        >
          <View style={styles.icon}>
            <Icon color={colors.textPrimary} name="copy-outline" size={18} />
          </View>
          <Text style={styles.label}>{MOBILE_COPY.attachFromClipboard}</Text>
        </Pressable>
      ) : null}
      {props.onInsert ? (
        <Pressable
          accessibilityRole="button"
          style={styles.row}
          testID="mobile-attach-insert"
          onPress={() => {
            chosen.current = "insert";
            props.onClose();
          }}
        >
          <View style={styles.icon}>
            <Icon color={colors.textPrimary} name="bookmark-outline" size={18} />
          </View>
          <Text style={styles.label}>{t("Insert reference")}</Text>
        </Pressable>
      ) : null}
      {promptLink === undefined ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: promptLink.disabled }}
          disabled={promptLink.disabled}
          onPress={() => {
            chosen.current = "prompt-link";
            props.onClose();
          }}
          style={[styles.row, promptLink.disabled ? styles.disabled : null]}
          testID="mobile-attach-prompt-link"
        >
          <View style={styles.icon}>
            <Icon color={colors.textPrimary} name="link-outline" size={18} />
          </View>
          <Text style={styles.label}>{MOBILE_COPY.promptLinkCopy}</Text>
        </Pressable>
      )}
    </BottomSheet>
  );
}
