import {
  connectorAppDisplayContext,
  relayConnectorAppCalls,
} from "@octant/client-runtime/connector-app-calls";
import type { ConnectorAppSavedFile } from "@octant/contracts/connector-apps";
import { Directory, File, Paths } from "expo-file-system";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { Alert, Linking, Platform, Share, StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import {
  appResultScript,
  appTouches,
  phoneConnectorAppAnswers,
  readWebViewMessage,
} from "./connectorAppBridge";
import { radii, useTheme } from "../../../design-system";
import { connectorAppAllowsLoad, connectorAppWebViewGrants } from "./connectorApp";
import type { ConnectorAppPageProps } from "./ConnectorAppPage";

function confirmLink(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      "Open link outside Octant?",
      url,
      [
        { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
        { text: "Open link", onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

/**
 * The app's ticketed page as the WebView's own document. The page is its own
 * parent. The phone reads one kind of message from it, a tool call the ticketed
 * page sends, and answers each by dispatching the computer's answer into the
 * page. The same path carries changes to the display mode. Nothing of Octant's session reaches it: no shared cookies,
 * a private store, and no file access. The page's own frame loads only the
 * one page, and a page that tries to leave is stopped, as a frame that loads
 * a second page is on the web. A subframe loads only what the page's policy
 * lets it frame: `blob:`, a blank or `srcdoc` document, or a declared frame
 * origin.
 */
export function ConnectorAppPage(props: ConnectorAppPageProps) {
  const { colors } = useTheme();
  const { frameOrigins, src, stop, ask, askHost, displayMode } = props;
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
  const shareMode = useCallback(() => {
    const { id, payload } = connectorAppDisplayContext(props.fullScreen);
    view.current?.injectJavaScript(appResultScript(id, payload));
  }, [props.fullScreen]);
  useEffect(shareMode, [shareMode]);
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
      onContentProcessDidTerminate={() => stop("The app's page went away, so it was stopped.")}
      onError={() => stop("The phone could not load the app's page.")}
      onHttpError={() => stop("The computer refused the app's page.")}
      onLoad={shareMode}
      onMessage={(event) => {
        relay.current?.take(readWebViewMessage(src, event.nativeEvent));
      }}
      onRenderProcessGone={() => stop("The app's page went away, so it was stopped.")}
      onShouldStartLoadWithRequest={(request) => {
        // iOS asks for subframe loads too, marked as not the top frame.
        const allowed = connectorAppAllowsLoad(
          { url: src, frameOrigins },
          { url: request.url, isTopFrame: request.isTopFrame },
        );
        if (!allowed && request.isTopFrame) {
          stop("The app tried to open another page, so it was stopped.");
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
      source={{ uri: src }}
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
