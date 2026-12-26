import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Linking,
  Platform,
  StyleSheet,
  View,
} from "react-native";
import { space, typography, useTheme } from "../../design-system";
import { EmptyPlace } from "../ui/EmptyPlace";
import { IconButton } from "../ui/IconButton";
import { Text } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { SitePage, type SitePageHandle } from "./SitePage";
import { SiteScreen } from "./SiteScreen";
import { SITES_COPY } from "./sitesCopy";
import type { ThreadSites } from "./useOpenSite";

const BUTTON = Platform.OS === "android" ? 48 : 44;

/** Whether a site takes the place of the thread's panes: open, or closed under the person's eyes. */
export function showsSite(sites: ThreadSites): boolean {
  return sites.state.kind === "open" || sites.state.kind === "ended";
}

/**
 * The thread's open site: over the whole screen, or beside the thread where
 * the window has a column for it. Moving between the two draws a new view, so
 * the page loads again where it was.
 */
export function ThreadSite(props: { readonly sites: ThreadSites; readonly beside: boolean }) {
  const [wantsFullScreen, setWantsFullScreen] = useState(false);
  const back = useRef<(() => boolean) | undefined>(undefined);
  const { sites } = props;
  if (!showsSite(sites)) return null;
  const fullScreen = !props.beside || wantsFullScreen;
  const view = (
    <SiteView
      backRef={back}
      fullScreen={fullScreen}
      onToggleFullScreen={
        props.beside ? () => setWantsFullScreen((current) => !current) : undefined
      }
      sites={sites}
    />
  );
  if (!fullScreen) return view;
  return (
    <SiteScreen
      // Android's Back goes back in the page first, as in a browser.
      onLeave={() => {
        if (back.current?.() !== true) sites.close();
      }}
    >
      {view}
    </SiteScreen>
  );
}

type Note =
  | { readonly kind: "ask"; readonly url: string; readonly text: string }
  | { readonly kind: "say"; readonly text: string };

function SiteView(props: {
  readonly sites: ThreadSites;
  readonly fullScreen: boolean;
  readonly onToggleFullScreen: (() => void) | undefined;
  readonly backRef: { current: (() => boolean) | undefined };
}) {
  const { colors } = useTheme();
  const { sites, backRef } = props;
  const { state, hostLabel } = sites;
  const site = state.kind === "open" ? state.site : undefined;
  const [place, setPlace] = useState({ path: "/", canGoBack: false });
  const [loading, setLoading] = useState(true);
  const [note, setNote] = useState<Note | undefined>();
  const [failure, setFailure] = useState<string | undefined>();
  const [page, setPage] = useState<SitePageHandle | undefined>();
  const [visit, setVisit] = useState(0);
  const at = useRef(place.path);
  at.current = place.path;
  // Each view opens by an address of its own, at the place the last one was.
  const entry = useMemo(() => site?.entryUrl(at.current), [site, visit]);
  const back = place.canGoBack && failure === undefined ? page?.back : undefined;
  useEffect(() => {
    backRef.current = () => {
      back?.();
      return back !== undefined;
    };
    return () => {
      backRef.current = undefined;
    };
  }, [back, backRef]);

  const visitAgain = useCallback(() => {
    setFailure(undefined);
    setLoading(true);
    setPlace((was) => ({ ...was, canGoBack: false }));
    setVisit((was) => was + 1);
  }, []);
  const say = useCallback((next: Note) => {
    setNote(next);
    AccessibilityInfo.announceForAccessibility(next.text);
  }, []);

  if (state.kind !== "open" && state.kind !== "ended") return null;
  const { port } = state.listener;
  const address = SITES_COPY.address(port, place.path === "/" ? "" : place.path);
  const stopped = state.kind === "ended" ? state.message : failure;
  const openAgain = state.kind === "ended" ? () => sites.open(state.listener) : visitAgain;

  return (
    <View style={styles.fill} testID="mobile-site">
      <View style={[styles.bar, { borderBottomColor: colors.hairline }]}>
        <IconButton
          accessibilityLabel={SITES_COPY.close}
          name="close"
          onPress={sites.close}
          size={BUTTON}
          testID="mobile-site-close"
          variant="ghost"
        />
        <IconButton
          accessibilityLabel={SITES_COPY.back}
          name="chevron-back"
          onPress={back}
          size={BUTTON}
          testID="mobile-site-back"
          variant="ghost"
        />
        <View
          accessibilityLabel={SITES_COPY.addressLabel(address, hostLabel)}
          accessible
          style={styles.address}
        >
          <Text
            ellipsizeMode="middle"
            numberOfLines={1}
            style={{
              color: colors.textPrimary,
              fontSize: typography.rowLabel.fontSize,
              fontWeight: "600",
            }}
            testID="mobile-site-address"
          >
            {address}
          </Text>
          <Text
            numberOfLines={1}
            style={{ color: colors.textSecondary, fontSize: typography.meta.fontSize }}
          >
            {SITES_COPY.onHost(hostLabel)}
          </Text>
        </View>
        {loading && stopped === undefined ? (
          <View style={styles.button}>
            <ActivityIndicator accessibilityLabel={SITES_COPY.loading} color={colors.accent} />
          </View>
        ) : (
          <IconButton
            accessibilityLabel={SITES_COPY.reload}
            name="refresh-outline"
            onPress={stopped === undefined ? page?.reload : undefined}
            size={BUTTON}
            testID="mobile-site-reload"
            variant="ghost"
          />
        )}
        {props.onToggleFullScreen === undefined ? null : (
          <IconButton
            accessibilityLabel={props.fullScreen ? SITES_COPY.besideThread : SITES_COPY.fullScreen}
            name={props.fullScreen ? "contract-outline" : "expand-outline"}
            onPress={props.onToggleFullScreen}
            size={BUTTON}
            testID="mobile-site-full-screen"
            variant="ghost"
          />
        )}
      </View>
      {note === undefined || stopped !== undefined ? null : (
        <SiteNote
          note={note}
          onDone={() => setNote(undefined)}
          onFailed={() => say({ kind: "say", text: SITES_COPY.outsideFailed })}
        />
      )}
      {stopped !== undefined ? (
        <EmptyPlace
          actions={[
            {
              label: SITES_COPY.openAgain,
              onPress: openAgain,
              testID: "mobile-site-open-again",
            },
          ]}
          icon="globe-outline"
          text={stopped}
        />
      ) : site === undefined || entry === undefined ? null : (
        <SitePage
          accessibilityLabel={SITES_COPY.pageLabel(SITES_COPY.address(port, ""))}
          entry={entry}
          key={entry === "about:blank" ? visit : entry}
          onElsewhere={(load) => {
            if (load.kind === "ask") {
              say({ kind: "ask", url: load.url, text: SITES_COPY.outsideAsk(load.address) });
            } else if (load.kind === "other-local") {
              say({ kind: "say", text: SITES_COPY.otherLocal(load.address, hostLabel) });
            }
          }}
          onLoading={setLoading}
          onPlace={setPlace}
          onReady={setPage}
          onStopped={(reason) => {
            if (reason === "elsewhere") return visitAgain();
            setFailure(reason === "gone" ? SITES_COPY.pageStopped : SITES_COPY.loadFailed);
          }}
          origin={site.pageOrigin}
          sample={site.sample}
          serverPort={site.serverPort}
        />
      )}
    </View>
  );
}

/**
 * What the page asked for that it does not get. It stands above the page
 * rather than over it: a page may ask again and again, and must never be able
 * to keep the person from closing it.
 */
function SiteNote(props: {
  readonly note: Note;
  readonly onDone: () => void;
  readonly onFailed: () => void;
}) {
  const { colors } = useTheme();
  const { note } = props;
  return (
    <View
      style={[styles.note, { backgroundColor: colors.control, borderBottomColor: colors.hairline }]}
      testID="mobile-site-note"
    >
      <Text
        style={{
          color: colors.textPrimary,
          fontSize: typography.detail.fontSize,
          lineHeight: typography.detail.lineHeight,
        }}
      >
        {note.text}
      </Text>
      <View style={styles.actions}>
        {note.kind === "ask" ? (
          <ToolButton
            label={SITES_COPY.outsideOpen}
            onPress={() => {
              props.onDone();
              Linking.openURL(note.url).catch(props.onFailed);
            }}
            testID="mobile-site-open-outside"
          />
        ) : null}
        <ToolButton
          label={SITES_COPY.outsideStay}
          onPress={props.onDone}
          testID="mobile-site-stay"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bar: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: space.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  button: { width: BUTTON, height: BUTTON, alignItems: "center", justifyContent: "center" },
  address: { flex: 1, minWidth: 0, paddingHorizontal: space.xs, paddingVertical: space.xs },
  note: {
    paddingHorizontal: space.md,
    paddingTop: space.sm,
    gap: space.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
