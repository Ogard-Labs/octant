import { useMemo, useRef } from "react";
import { StyleSheet } from "react-native";
import { Text } from "./Text";
import type { MobileIconName } from "./symbols";
import type { MobileAttachmentSource } from "@octant/client-runtime";
import { t } from "../language/translate";
import { MOBILE_COPY } from "../copy";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { useTheme } from "../../design-system";
import { BottomSheet } from "./BottomSheet";
import { ListRow, ListSection } from "./NativeChrome";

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
  const { colors } = useTheme("sheet");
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
      }),
    [colors],
  );
  const row = (
    choice: NonNullable<typeof chosen.current>,
    look: { readonly label: string; readonly icon: MobileIconName },
    disabled = false,
  ) => (
    <ListRow
      key={choice}
      accessory="none"
      disabled={disabled}
      icon={look.icon}
      label={look.label}
      onPress={() => {
        chosen.current = choice;
        props.onClose();
      }}
      testID={`mobile-attach-${choice}`}
    />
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
      <ListSection>
        {props.sources.map((source) => row(source, SOURCE_PRESENTATION[source]))}
        {props.onPasteImage !== undefined && props.sources.includes("library")
          ? row("clipboard", { label: MOBILE_COPY.attachFromClipboard, icon: "copy-outline" })
          : null}
        {props.onInsert
          ? row("insert", { label: t("Insert reference"), icon: "bookmark-outline" })
          : null}
        {promptLink === undefined
          ? null
          : row(
              "prompt-link",
              { label: MOBILE_COPY.promptLinkCopy, icon: "link-outline" },
              promptLink.disabled,
            )}
      </ListSection>
    </BottomSheet>
  );
}
