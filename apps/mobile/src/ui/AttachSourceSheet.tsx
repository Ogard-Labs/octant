import { useMemo, useRef } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Text";
import { Icon } from "./Icon";
import type { MobileIconName } from "./symbols";
import type { MobileAttachmentSource } from "@octant/client-runtime";
import { MOBILE_COPY } from "../copy";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { radii, useTheme } from "../../design-system";
import { BottomSheet } from "./BottomSheet";

export interface AttachSourceSheetProps {
  readonly visible: boolean;
  /** Only the sources this thread's mode and model take; the host decides the rest. */
  readonly sources: ReadonlyArray<MobileAttachmentSource>;
  readonly onClose: () => void;
  readonly onSelect: (source: MobileAttachmentSource) => void;
  /** Optional explicit clipboard image paste, offered only when images are accepted. */
  readonly onPasteImage?: (() => void) | undefined;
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
  // The camera or picker opens once this sheet has gone.
  const chosen = useRef<MobileAttachmentSource | "clipboard" | undefined>(undefined);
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
        else if (source !== undefined) props.onSelect(source);
      }}
      size="fitted"
      testID="mobile-attach-sheet"
      title={MOBILE_COPY.attachSheetTitle}
      visible={props.visible}
    >
      <Text style={styles.help}>{MOBILE_COPY.attachSheetHelp}</Text>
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
    </BottomSheet>
  );
}
