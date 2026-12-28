import * as Clipboard from "expo-clipboard";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  ScrollView,
  Share,
  StyleSheet,
  View,
} from "react-native";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import {
  createMobileThreadVisitorLinksClient,
  type ThreadVisitorLinksFailure,
} from "@octant/client-runtime/thread-visitor-links-client";
import {
  VISITOR_LINK_DEFAULT_LIFETIME_MS,
  VISITOR_LINK_MAX_LIFETIME_MS,
  type MovedThreadReference,
} from "@octant/contracts";
import type {
  ThreadVisitorLink,
  ThreadVisitorLinks,
  ThreadVisitorShareResult,
} from "@octant/contracts/thread-visitor-links";
import { radii, space, typography, useTheme } from "../../design-system";
import { pollWhileActive } from "../runtime/pollWhileActive";
import { nativeAppActivity } from "../runtime/usePolledResource";
import { BottomSheet } from "../ui/BottomSheet";
import { hapticFailure, hapticSuccess } from "../ui/haptics";
import { ListNote, ListSection } from "../ui/NativeChrome";
import { SegmentedControl } from "../ui/SegmentedControl";
import { Text } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { THREAD_SHARE_COPY } from "./threadShareCopy";
import { spokenLocale, tShared } from "../language/translate";

const REREAD_MS = 15_000;
const LIFETIMES = [
  { id: "hour", label: THREAD_SHARE_COPY.hour, ms: 60 * 60 * 1_000 },
  { id: "day", label: THREAD_SHARE_COPY.day, ms: VISITOR_LINK_DEFAULT_LIFETIME_MS },
  { id: "week", label: THREAD_SHARE_COPY.week, ms: VISITOR_LINK_MAX_LIFETIME_MS },
] as const;

type SharedLink = Extract<ThreadVisitorShareResult, { status: "shared" }>;

const when = (at: number) =>
  new Date(at).toLocaleString(spokenLocale(), { dateStyle: "medium", timeStyle: "short" });

function failureWords(failure: ThreadVisitorLinksFailure, host: string, lost: string): string {
  if (failure === "update-host") return THREAD_SHARE_COPY.updateHost(host);
  return failure === "not-allowed" ? THREAD_SHARE_COPY.notAllowed(host) : lost;
}

/**
 * A live, read-only link to one thread for someone outside the person's
 * computers. The thread's computer signs, checks and ends every link; the
 * phone shows a new link's secret once and keeps none of it
 * (hub-and-spokes.md, Visitor links).
 */
export function VisitorShareSheet(props: {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly host: string;
  readonly thread: MovedThreadReference;
  readonly title: string;
  readonly transport: MobileRemoteTransport;
}) {
  const { visible } = props;
  return (
    <BottomSheet
      onClose={props.onClose}
      size="full"
      testID="mobile-share-visitor"
      title={THREAD_SHARE_COPY.visitorTitle}
      visible={visible}
    >
      {/* A closed sheet forgets the link it showed. */}
      {visible ? <VisitorShare {...props} /> : null}
    </BottomSheet>
  );
}

function VisitorShare(props: Parameters<typeof VisitorShareSheet>[0]) {
  const { colors } = useTheme();
  const { host, transport } = props;
  const { mode, threadId } = props.thread;
  const client = useMemo(() => createMobileThreadVisitorLinksClient(transport), [transport]);
  const [view, setView] = useState<ThreadVisitorLinks>();
  const [failure, setFailure] = useState<ThreadVisitorLinksFailure>();
  const [lifetime, setLifetime] = useState<(typeof LIFETIMES)[number]["id"]>("day");
  const [shared, setShared] = useState<SharedLink>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const here = useRef(true);
  const reads = useRef(0);

  const read = useCallback(async () => {
    const mine = ++reads.current;
    const answer = await client.read({ mode, threadId });
    // An earlier read never answers last and brings back a stopped link.
    if (!here.current || mine !== reads.current) return;
    if (typeof answer === "string") setFailure(answer);
    else {
      setView(answer);
      setFailure(undefined);
    }
  }, [client, mode, threadId]);
  useEffect(() => {
    here.current = true;
    void read();
    const stop = pollWhileActive({
      run: () => void read(),
      intervalMs: REREAD_MS,
      activity: nativeAppActivity,
    });
    return () => {
      here.current = false;
      stop();
    };
  }, [read]);

  const say = (words: string, went: boolean) => {
    if (went) hapticSuccess();
    else hapticFailure();
    AccessibilityInfo.announceForAccessibility(tShared(words));
    if (here.current) setNotice(words);
  };
  const make = async () => {
    const chosen = LIFETIMES.find((entry) => entry.id === lifetime);
    if (busy || chosen === undefined) return;
    setBusy(true);
    setNotice(undefined);
    const answer = await client.share({ mode, threadId, lifetimeMs: chosen.ms });
    if (!here.current) return;
    if (typeof answer === "string")
      say(failureWords(answer, host, THREAD_SHARE_COPY.shareLost(host)), false);
    else if (answer.status === "refused") say(THREAD_SHARE_COPY.refusals[answer.kind](host), false);
    else {
      hapticSuccess();
      AccessibilityInfo.announceForAccessibility(
        whole(answer) ? THREAD_SHARE_COPY.secret : THREAD_SHARE_COPY.secretPath,
      );
      setShared(answer);
    }
    setBusy(false);
    await read();
  };
  const stop = async (link: ThreadVisitorLink) => {
    if (busy) return;
    setBusy(true);
    setNotice(undefined);
    const answer = await client.stop({ mode, threadId, linkId: link.linkId });
    if (!here.current) return;
    if (typeof answer === "string")
      say(failureWords(answer, host, THREAD_SHARE_COPY.stopLost(host)), false);
    else {
      if (shared?.linkId === link.linkId) setShared(undefined);
      if (answer.status === "stopped") say(THREAD_SHARE_COPY.stopped, true);
      else say(THREAD_SHARE_COPY.linkEnded, false);
    }
    setBusy(false);
    await read();
  };
  const copy = async (link: SharedLink) => {
    const copied = await Clipboard.setStringAsync(link.url).then(
      () => true,
      () => false,
    );
    say(
      !copied
        ? THREAD_SHARE_COPY.copyFailed
        : whole(link)
          ? THREAD_SHARE_COPY.linkCopied
          : THREAD_SHARE_COPY.pathCopied,
      copied,
    );
  };

  const setup = view?.setup;
  const canMake = view !== undefined && setup !== "no-hub" && setup !== "not-allowed";
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Text style={[styles.lead, { color: colors.textSecondary }]}>
        {THREAD_SHARE_COPY.visitorLead(props.title, host)}
      </Text>
      {setup === undefined || setup === "ready" ? null : (
        <ListSection testID={`mobile-visitor-${setup}`}>
          <ListNote icon="globe-outline" last text={THREAD_SHARE_COPY.setup[setup](host)} />
        </ListSection>
      )}
      {failure === undefined ? null : (
        <ListSection testID={`mobile-visitor-${failure}`}>
          <ListNote last text={failureWords(failure, host, THREAD_SHARE_COPY.unreachable(host))} />
        </ListSection>
      )}
      {failure === "unconfirmed" ? (
        <View style={styles.actions}>
          <ToolButton
            label={THREAD_SHARE_COPY.tryAgain}
            onPress={() => void read()}
            testID="mobile-visitor-try-again"
          />
        </View>
      ) : null}
      {view === undefined && failure === undefined ? (
        <View
          accessibilityLabel={THREAD_SHARE_COPY.reading}
          accessibilityRole="progressbar"
          style={styles.reading}
        >
          <ActivityIndicator color={colors.accent} />
          <Text style={[styles.text, { color: colors.textSecondary }]}>
            {THREAD_SHARE_COPY.reading}
          </Text>
        </View>
      ) : null}
      {shared !== undefined ? (
        <ListSection testID="mobile-visitor-new-link" title={THREAD_SHARE_COPY.newLink}>
          <View style={styles.panel}>
            <Text style={[styles.text, { color: colors.textPrimary }]}>
              {whole(shared) ? THREAD_SHARE_COPY.secret : THREAD_SHARE_COPY.secretPath}
            </Text>
            <Text
              selectable
              style={[styles.url, { color: colors.textPrimary, backgroundColor: colors.control }]}
              testID="mobile-visitor-url"
            >
              {shared.url}
            </Text>
            {shared.published ? null : (
              <Text style={[styles.meta, { color: colors.textSecondary }]}>
                {THREAD_SHARE_COPY.notTaken(host)}
              </Text>
            )}
            <View style={styles.buttons}>
              <ToolButton
                label={THREAD_SHARE_COPY.done}
                onPress={() => {
                  setShared(undefined);
                  setNotice(undefined);
                }}
                testID="mobile-visitor-done"
              />
              <ToolButton
                label={whole(shared) ? THREAD_SHARE_COPY.copyLink : THREAD_SHARE_COPY.copyPath}
                onPress={() => void copy(shared)}
                testID="mobile-visitor-copy"
              />
              {whole(shared) ? (
                <ToolButton
                  label={THREAD_SHARE_COPY.share}
                  // Dismissing the system's sheet is an answer, not a failure.
                  onPress={() =>
                    void Share.share({ message: shared.url }).catch(() => copy(shared))
                  }
                  primary
                  testID="mobile-visitor-share"
                />
              ) : null}
            </View>
          </View>
        </ListSection>
      ) : canMake ? (
        <ListSection title={THREAD_SHARE_COPY.ends}>
          <View style={styles.panel}>
            <SegmentedControl
              onSelect={setLifetime}
              optionTestID={(id) => `mobile-visitor-${id}`}
              options={LIFETIMES}
              selected={lifetime}
              testID="mobile-visitor-lifetime"
            />
            <View style={styles.buttons}>
              <ToolButton
                busy={busy}
                disabled={failure !== undefined}
                label={THREAD_SHARE_COPY.make}
                onPress={() => void make()}
                primary
                testID="mobile-visitor-make"
              />
            </View>
          </View>
        </ListSection>
      ) : null}
      {notice === undefined ? null : (
        <Text
          accessibilityRole="alert"
          style={[styles.lead, { color: colors.textPrimary }]}
          testID="mobile-visitor-notice"
        >
          {tShared(notice)}
        </Text>
      )}
      {view === undefined ? null : (
        <ListSection testID="mobile-visitor-links" title={THREAD_SHARE_COPY.shared}>
          {view.links.length === 0 ? (
            <ListNote last text={THREAD_SHARE_COPY.nothingShared} tone={colors.textSecondary} />
          ) : (
            view.links.map((link, index) => (
              <View
                key={link.linkId}
                style={[
                  styles.link,
                  index === view.links.length - 1
                    ? null
                    : {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: colors.hairline,
                      },
                ]}
              >
                <View style={styles.linkText}>
                  <Text style={[styles.text, { color: colors.textPrimary }]}>
                    {THREAD_SHARE_COPY.readOnly}
                  </Text>
                  <Text style={[styles.meta, { color: colors.textSecondary }]}>
                    {THREAD_SHARE_COPY.until(when(link.expiresAt), link.opened)}
                  </Text>
                </View>
                <ToolButton
                  accessibilityLabel={THREAD_SHARE_COPY.stopLabel(when(link.expiresAt))}
                  // Rows kept from before a failed read may have ended since.
                  disabled={busy || failure !== undefined}
                  label={THREAD_SHARE_COPY.stop}
                  onPress={() => void stop(link)}
                  testID={`mobile-visitor-stop-${link.linkId}`}
                />
              </View>
            ))
          )}
        </ListSection>
      )}
    </ScrollView>
  );
}

/** The computer answers a whole link once it knows its public address. */
const whole = (link: SharedLink) => link.url.startsWith("https://");

const styles = StyleSheet.create({
  content: { paddingTop: space.sm, paddingBottom: space.xl },
  lead: {
    ...typography.body,
    paddingHorizontal: space.md + space.md,
    marginBottom: space.md,
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
  },
  text: { ...typography.body },
  meta: { ...typography.meta },
  panel: { padding: space.md, gap: space.md },
  url: { ...typography.detail, padding: space.sm, borderRadius: radii.sm },
  buttons: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: space.sm },
  actions: { flexDirection: "row", justifyContent: "flex-end", paddingHorizontal: space.md },
  link: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.sm,
    marginLeft: space.md,
    paddingRight: space.md,
    paddingVertical: space.sm,
  },
  linkText: { flexGrow: 1, flexShrink: 1, flexBasis: 160, gap: 1 },
  reading: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    padding: space.lg,
  },
});
