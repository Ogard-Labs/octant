import type { ConnectorAppCall } from "@octant/client-runtime/connector-app-calls";
import type {
  ConnectorAppPermission,
  ConnectorAppToolCallOutcome,
} from "@octant/contracts/connector-apps";
import { typography, useTheme } from "../../../design-system";
import { Text } from "../../ui/Text";

export interface ConnectorAppPageProps {
  readonly src: string;
  readonly title: string;
  readonly permissions: ReadonlyArray<ConnectorAppPermission>;
  /** The origins the page's policy lets it frame, which a subframe may load. */
  readonly frameOrigins: ReadonlyArray<string>;
  readonly stop: (note: string) => void;
  /** Asks the computer for a tool call the page made. */
  readonly ask: (
    call: ConnectorAppCall,
    signal: AbortSignal,
  ) => Promise<ConnectorAppToolCallOutcome>;
}

/**
 * The browser build (the development mock) has no WebView, so it draws no
 * page; the phone's own build draws it in `ConnectorAppPage.native.tsx`.
 */
export function ConnectorAppPage(_props: ConnectorAppPageProps) {
  const { colors } = useTheme();
  return (
    <Text style={{ color: colors.textSecondary, fontSize: typography.caption.fontSize }}>
      The app runs in the phone app.
    </Text>
  );
}
