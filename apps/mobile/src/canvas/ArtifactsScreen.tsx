import { useEffect, useState } from "react";
import { View } from "react-native";
import { useIsFocused, useRoute } from "@react-navigation/native";
import { space } from "../../design-system";
import { useMobileThreadActions } from "../inbox/MobileThreadsContext";
import { t } from "../language/translate";
import { ScreenBody } from "../navigation/ScreenBody";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { hostHealthIsStale } from "../pulls/pullRequestPresentation";
import { useMobileSession } from "../session/MobileSessionContext";
import { ChoicePill } from "../ui/ChoicePill";
import { EmptyPlace } from "../ui/EmptyPlace";
import { ListRow } from "../ui/NativeChrome";
import { MIN_TAP_TARGET } from "../ui/touchTarget";
import { CanvasLibrarySheet } from "./CanvasLibrarySheet";

/** One paired library at a time. Never move an open item onto another computer. */
export function ArtifactsScreen() {
  const { hosts, health, placementHostId, transportForHost, resumeHost, environment } =
    useMobileSession();
  const { lastStanding } = useMobileThreadActions();
  const focused = useIsFocused();
  const route = useRoute();
  const initial =
    hosts.find((entry) => entry.hostId === placementHostId) ??
    hosts.find((entry) => transportForHost(entry.hostId) !== undefined) ??
    hosts[0];
  const [choice, choose] = useState(initial?.hostId);
  // Pairings may still be loading on mount. Once a library opens, stay on
  // that computer even if another becomes active or the connection drops.
  useEffect(() => {
    if (choice === undefined && initial !== undefined) choose(initial.hostId);
  }, [choice, initial]);
  const host = hosts.find((entry) => entry.hostId === choice);
  const transport = host && transportForHost(host.hostId);
  const standing = host && lastStanding(host.hostId);
  const demo = environment.kind === "mock";
  const unavailable = !host || !transport || hostHealthIsStale(host.hostId, health);
  const computerPicker =
    hosts.length > 1 || (host === undefined && hosts.length > 0) ? (
      <ChoicePill
        title={t("Computer")}
        selected={host?.hostId ?? ""}
        options={hosts.map((entry) => ({ id: entry.hostId, label: entry.label }))}
        onSelect={choose}
        testID="mobile-artifact-host"
      />
    ) : null;
  return (
    <ScreenBody style={{ flex: 1 }} testID="mobile-artifacts">
      <ScreenHeader
        place={route.name === "artifactsRoot"}
        title={t("Artifacts")}
        subtitle={hosts.length === 1 ? host?.label : undefined}
      />
      {unavailable ? (
        <>
          {computerPicker && (
            <View
              style={{
                alignSelf: "flex-start",
                marginHorizontal: space.md,
                minHeight: MIN_TAP_TARGET,
                justifyContent: "center",
              }}
            >
              {computerPicker}
            </View>
          )}
          <EmptyPlace
            icon="layers-outline"
            text={
              hosts.length === 0
                ? t("Connect a computer to see its artifacts.")
                : t("This computer’s library is unavailable.")
            }
          />
          {host ? (
            <ListRow
              label={t("Reconnect")}
              icon="refresh-outline"
              last
              onPress={() => resumeHost(host.origin)}
            />
          ) : null}
        </>
      ) : (
        <CanvasLibrarySheet
          key={JSON.stringify([
            host.hostId,
            host.hostKeyFingerprint,
            host.keyId,
            standing?.actsAsHostPerson,
            standing?.accessLevel,
          ])}
          embedded
          computerPicker={computerPicker}
          offlineDemo={demo}
          computerLabel={host.label}
          visible={focused}
          onClose={() => undefined}
          transport={transport}
          origin={host.origin}
          actsAsHostPerson={!demo && standing?.actsAsHostPerson === true}
          watchingOnly={demo || !standing || standing.accessLevel === "read-only"}
          stale={false}
        />
      )}
    </ScreenBody>
  );
}
