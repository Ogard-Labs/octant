import {
  connectorAppDisplayContext,
  connectorAppPairedShell,
  relayConnectorAppCalls,
} from "@octant/client-runtime/connector-app-calls";
import type { ConnectorAppSavedFile } from "@octant/contracts/connector-apps";
import { Directory, File, Paths } from "expo-file-system";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { Alert, Linking, Platform, Share, StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import {
  appLeftFrame,
  appResultScript,
  appTouches,
  phoneConnectorAppAnswers,
  readWebViewMessage,
} from "./connectorAppBridge";
import { radii, useTheme } from "../../../design-system";
import { connectorAppAllowsLoad, connectorAppWebViewGrants } from "./connectorApp";
import type { ConnectorAppPageProps } from "./ConnectorAppPage";
import { t } from "../../language/translate";

function confirmLink(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      t("Open link outside Octant?"),
      url,
      [
        { text: t("Cancel"), style: "cancel", onPress: () => resolve(false) },
        { text: t("Open link"), onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

/**
 * The phone's local document relays calls and display changes for a sandboxed
 * app frame. A legacy ticket can instead load a direct page. Neither receives
 * Octant's session. Both use private storage without shared cookies or file
 * access. A second page stops the app. Its subframes may load only local
 * documents and declared frame origins.
 */
export function ConnectorAppPage(props: ConnectorAppPageProps) {
  const { colors, scheme } = useTheme();
  const { frameOrigins, source, stop, ask, askHost, displayMode, permissions } = props;
  const document = useMemo(
    () =>
      source.kind === "paired"
        ? {
            html: connectorAppPairedShell(source.html, permissions, source.relayId),
            baseUrl: "about:blank",
          }
        : { uri: source.uri },
    [permissions, source],
  );
  const src = source.kind === "paired" ? "about:blank" : source.uri;
  // The library's component is generic over extra props; this page adds none.
  const view = useRef<WebView<unknown> | null>(null);
  const relay = useRef<ReturnType<typeof relayConnectorAppCalls> | undefined>(undefined);
  const touches = useRef(appTouches()).current;
  // Stopping the page or closing the view withdraws every call still waiting.
  useEffect(() => {
    const relayed = relayConnectorAppCalls({
      ask: phoneConnectorAppAnswers({
        tool: ask,
        host: askHost,
        save: shareFiles,
        touchedAt: touches.touchedAt,
        confirmLink,
        openURL: (url) => Linking.openURL(url),
        displayMode,
      }),
      post: (id, payload) => view.current?.injectJavaScript(appResultScript(id, payload)),
    });
    relay.current = relayed;
    return () => relayed.close();
  }, [ask, askHost, displayMode, touches]);
  const shareContext = useCallback(() => {
    const { id, payload } = connectorAppDisplayContext(props.fullScreen, scheme);
    view.current?.injectJavaScript(appResultScript(id, payload));
  }, [props.fullScreen, scheme]);
  useEffect(shareContext, [shareContext]);
  const grants = connectorAppWebViewGrants(props.permissions);
  const style = useMemo(
    () =>
      StyleSheet.create({
        page: {
          flex: 1,
          borderRadius: radii.md,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
          backgroundColor: colors.control,
        },
      }).page,
    [colors],
  );
  const page = (
    <WebView
      accessibilityLabel={props.title}
      allowFileAccess={false}
      allowsLinkPreview={false}
      cacheEnabled={false}
      geolocationEnabled={grants.geolocationEnabled}
      incognito
      javaScriptCanOpenWindowsAutomatically={false}
      javaScriptEnabled
      mediaCapturePermissionGrantType={grants.mediaCapturePermissionGrantType}
      mediaPlaybackRequiresUserAction
      nestedScrollEnabled
      onContentProcessDidTerminate={() => stop(t("The app's page went away, so it was stopped."))}
      onError={() => stop(t("The phone could not load the app's page."))}
      onHttpError={() => stop(t("The computer refused the app's page."))}
      onLoad={shareContext}
      onMessage={(event) => {
        const message = readWebViewMessage(
          source.kind === "paired" ? source : src,
          event.nativeEvent,
        );
        if (source.kind === "paired" && appLeftFrame(message)) {
          relay.current?.close();
          stop(t("The app tried to open another page, so it was stopped."));
          return;
        }
        relay.current?.take(message);
      }}
      onRenderProcessGone={() => stop(t("The app's page went away, so it was stopped."))}
      onShouldStartLoadWithRequest={(request) => {
        // iOS asks for subframe loads too, marked as not the top frame.
        const allowed = connectorAppAllowsLoad(
          { url: src, frameOrigins },
          { url: request.url, isTopFrame: request.isTopFrame },
        );
        if (!allowed && request.isTopFrame !== false) {
          stop(t("The app tried to open another page, so it was stopped."));
        }
        return allowed;
      }}
      // Every address reaches the check above.
      // A narrower list would hand each refused address to the system to
      // open in another app, which is how the library treats an address
      // outside its list.
      originWhitelist={["*"]}
      ref={view}
      setSupportMultipleWindows={false}
      sharedCookiesEnabled={false}
      source={document}
      style={style}
      thirdPartyCookiesEnabled={false}
    />
  );
  // A touch in the page reaches this view first, which is how a link knows the person asked.
  return (
    <View
      style={{ flex: 1 }}
      onTouchMove={(event) => touches.move(event.nativeEvent.pageX, event.nativeEvent.pageY)}
      onTouchStart={(event) => touches.start(event.nativeEvent.pageX, event.nativeEvent.pageY)}
    >
      {page}
    </View>
  );
}

/**
 * Saves each file the person allowed where they choose. Android's share sheet
 * drops a file address (React Native's `Share` sends only a title and text
 * there), so Android asks for a folder through the system's own picker and
 * writes into it; iOS hands each file to the share sheet, whose copy in the
 * app's cache goes with the sheet.
 */
async function shareFiles(files: ReadonlyArray<ConnectorAppSavedFile>): Promise<boolean> {
  const bytes = (saved: ConnectorAppSavedFile) =>
    Uint8Array.from(atob(saved.base64), (character) => character.charCodeAt(0));
  if (Platform.OS === "android") {
    let folder: Directory;
    try {
      folder = await Directory.pickDirectoryAsync();
    } catch {
      // The person closed the picker: nothing was saved.
      return false;
    }
    for (const saved of files) folder.createFile(saved.name, saved.mimeType).write(bytes(saved));
    return true;
  }
  for (const saved of files) {
    const file = new File(
      Paths.cache,
      `octant-app-${globalThis.crypto.randomUUID()}-${saved.name}`,
    );
    try {
      file.create();
      file.write(bytes(saved));
      await Share.share({ url: file.uri, title: saved.name });
    } finally {
      if (file.exists) file.delete();
    }
  }
  return true;
}
