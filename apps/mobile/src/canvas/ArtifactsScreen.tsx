import { useEffect, useState } from "react";
import { Platform, View } from "react-native";
import { useIsFocused, usePreventRemove, useRoute } from "@react-navigation/native";
import { space } from "../../design-system";
import { useMobileThreadActions } from "../inbox/MobileThreadsContext";
import { t } from "../language/translate";
import { useHidePlaceTabs } from "../navigation/hidePlaceTabs";
import { PageScroll } from "../navigation/pageScroll";
import { ScreenBody } from "../navigation/ScreenBody";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { hostHealthIsStale } from "../pulls/pullRequestPresentation";
import { useMobileSession } from "../session/MobileSessionContext";
import { ChoicePill } from "../ui/ChoicePill";
import { EmptyPlace } from "../ui/EmptyPlace";
import { ListRow } from "../ui/NativeChrome";
import { MIN_TAP_TARGET } from "../ui/touchTarget";
import { CanvasLibrarySheet, type ArtifactHeaderState } from "./CanvasLibrarySheet";

function ArtifactHeader({
  query,
  setQuery,
  onBack,
  place,
  subtitle,
}: ArtifactHeaderState & {
  readonly place: boolean;
  readonly subtitle: string | undefined;
}) {
  const focused = useIsFocused();
  const reading = onBack !== undefined;
  useHidePlaceTabs(reading);
  usePreventRemove(focused && reading, () => onBack?.());
  return (
    <ScreenHeader
      key={reading ? "detail" : "library"}
      place={place}
      title={t("Artifacts")}
      subtitle={subtitle}
      {...(!reading &&
        Platform.OS !== "web" && {
          search: { placeholder: t("Search artifacts"), text: query, onChangeText: setQuery },
        })}
    />
  );
}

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
        look="filter"
        title={t("Computer")}
        selected={host?.hostId ?? ""}
        options={hosts.map((entry) => ({ id: entry.hostId, label: entry.label }))}
        onSelect={choose}
        testID="mobile-artifact-host"
      />
    ) : null;
  const place = route.name === "artifactsRoot";
  const subtitle = hosts.length === 1 ? host?.label : undefined;
  return (
    <ScreenBody style={{ flex: 1 }} testID="mobile-artifacts">
      {unavailable ? (
        <>
          <ScreenHeader place={place} title={t("Artifacts")} subtitle={subtitle} />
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
          <PageScroll contentContainerStyle={{ flexGrow: 1 }}>
            <EmptyPlace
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
          </PageScroll>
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
          renderHeader={(state) => <ArtifactHeader {...state} place={place} subtitle={subtitle} />}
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
