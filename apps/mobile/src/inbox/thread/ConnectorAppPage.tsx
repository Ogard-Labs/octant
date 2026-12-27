import type { ConnectorAppSurface } from "@octant/client-runtime/connector-app-calls";
import type { ConnectorAppPermission } from "@octant/contracts/connector-apps";
import { typography, useTheme } from "../../../design-system";
import { Text } from "../../ui/Text";
import type { ConnectorAppSource } from "./connectorApp";
import { t } from "../../language/translate";

export interface ConnectorAppPageProps {
  readonly fullScreen: boolean;
  readonly source: ConnectorAppSource;
  readonly title: string;
  readonly displayMode: ConnectorAppSurface["displayMode"];
  readonly permissions: ReadonlyArray<ConnectorAppPermission>;
  /** The origins the page's policy lets it frame, which a subframe may load. */
  readonly frameOrigins: ReadonlyArray<string>;
  readonly stop: (note: string) => void;
  /** Asks the computer for a tool call the page made. */
  readonly ask: ConnectorAppSurface["tool"];
  /** Asks the computer for one of the page's other requests. */
  readonly askHost: ConnectorAppSurface["host"];
}

/**
 * The browser build (the development mock) has no WebView, so it draws no
 * page; the phone's own build draws it in `ConnectorAppPage.native.tsx`.
 */
export function ConnectorAppPage(_props: ConnectorAppPageProps) {
  const { colors } = useTheme();
  return (
    <Text style={{ color: colors.textSecondary, fontSize: typography.caption.fontSize }}>
      {t("The app runs in the phone app.")}
    </Text>
  );
}
