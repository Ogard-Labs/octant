import { Alert } from "react-native";
import { mobileDraftsReady } from "../inbox/MobileThreadsContext";
import { acceptContinuationDraft, liveThreadDrafts } from "../inbox/threadDrafts";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import {
  answerPhoneContinuation,
  readPhoneContinuation,
} from "@octant/client-runtime/continue-on-desktop";
import { space, typography } from "../../design-system/tokens";
import { useTheme } from "../../design-system/theme";
import { nativeAppActivity, usePolledResource } from "../runtime/usePolledResource";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { Text } from "../ui/Text";
import type { MobileStackParams } from "./routes";

const names = { thread: "Thread", turn: "Message", diff: "Diff", design: "Design" };

/** Mounted inside the vault, only for a live connection to a paired computer. */
export function PhoneContinuationNotice({
  transport,
  computer,
  hostKeyFingerprint,
  onOpen,
  onUnavailable,
}: {
  readonly transport: MobileRemoteTransport;
  readonly computer: string;
  readonly hostKeyFingerprint: string;
  readonly onOpen: (params: MobileStackParams["thread"]) => void;
  readonly onUnavailable: () => void;
}) {
  const { colors } = useTheme();
  const load = useCallback(async () => {
    const offer = await readPhoneContinuation(transport);
    return offer && { offer, transport };
  }, [transport]);
  const pending = usePolledResource(load, { intervalMs: 5000 });
  const [answered, setAnswered] = useState<string>();
  const active = useRef<MobileRemoteTransport | undefined>(undefined);
  useEffect(() => {
    active.current = transport;
    return () => {
      active.current = undefined;
    };
  }, [transport]);
  const offer =
    pending.value?.transport === transport && pending.error === undefined
      ? pending.value.offer
      : undefined;
  if (!offer || offer.requestId === answered) return null;
  const { requestId, hasDraft } = offer;
  async function answer(kind: "open" | "open-with-draft" | "dismiss") {
    if (active.current !== transport || !nativeAppActivity.isActive()) return;
    const acceptDraft = kind === "open-with-draft" && hasDraft;
    if (acceptDraft && !mobileDraftsReady()) {
      Alert.alert("Still restoring drafts", "Try again once your drafts are available.");
      return;
    }
    setAnswered(requestId);
    const location = await answerPhoneContinuation(transport, transport.hostId, kind, requestId);
    if (kind === "dismiss" || active.current !== transport || !nativeAppActivity.isActive()) return;
    if (!location) return onUnavailable();
    const { target, title, projectId } = location;
    if (acceptDraft && location.draftText) {
      const key = [hostKeyFingerprint, transport.hostId, target.mode, target.threadId].join(":");
      if (!acceptContinuationDraft(liveThreadDrafts, key, location.draftText))
        Alert.alert("Your existing draft was kept", "The other draft stays on your computer.");
    }
    onOpen({
      row: {
        hostId: transport.hostId,
        mode: target.mode,
        threadId: target.threadId,
        title,
        ...(projectId === undefined ? {} : { projectId }),
        status: "active",
        freshness: new Date(0).toISOString(),
      },
      focusTurnId: target.turnId,
      focusMessage: target.message,
      focusDiff: target.diff && { ...target.diff, requestId },
      focusDesign: target.canvas && { ...target.canvas, requestId },
    });
  }
  return (
    <SafeAreaView edges={["top"]} style={{ backgroundColor: colors.surfaceElevatedSolid }}>
      <View
        accessibilityLiveRegion="polite"
        testID="mobile-phone-continuation"
        style={{
          paddingHorizontal: space.md,
          paddingVertical: space.sm,
          flexDirection: "row",
          alignItems: "center",
          columnGap: space.sm,
          rowGap: space.xs,
          justifyContent: "flex-end",
          flexWrap: "wrap",
        }}
      >
        <View style={{ flexGrow: 1, flexBasis: 155, gap: space.xs }}>
          <Text
            numberOfLines={2}
            style={{
              color: colors.textPrimary,
              fontSize: typography.detail.fontSize,
              fontWeight: "600",
            }}
          >
            Continue from {computer}
          </Text>
          <Text
            numberOfLines={2}
            style={{ color: colors.textSecondary, fontSize: typography.detail.fontSize }}
          >
            {names[offer.destination]} · {formatScreenshotSafeLabel(offer.title)}
          </Text>
        </View>
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            maxWidth: "100%",
            justifyContent: "flex-end",
            columnGap: space.md,
          }}
        >
          {(["dismiss", "open", "open-with-draft"] as const).map((kind) =>
            kind === "open-with-draft" && !hasDraft ? null : (
              <Pressable
                key={kind}
                accessibilityRole="button"
                testID={"mobile-phone-continuation-" + kind}
                onPress={() => void answer(kind)}
                style={{
                  maxWidth: "100%",
                  minHeight: 44,
                  minWidth: 44,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text style={{ color: kind === "dismiss" ? colors.textSecondary : colors.accent }}>
                  {kind === "open-with-draft"
                    ? "Open with draft"
                    : kind === "open"
                      ? "Open"
                      : "Dismiss"}
                </Text>
              </Pressable>
            ),
          )}
        </View>
      </View>
    </SafeAreaView>
  );
}
