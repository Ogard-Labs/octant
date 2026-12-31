import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshControl, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { ThemeSwitch } from "../ui/ThemeSwitch";
import type { MobileUsageAccount, MobileUsageWindowRow } from "@octant/client-runtime";
import { PROVIDER_GLYPH_COLOR_FALLBACKS, PROVIDER_USAGE_COLOR_FALLBACKS } from "@octant/theme";
import { radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY, MOBILE_SCREEN_TITLES } from "../copy";
import { STAGE_COLUMN_WIDTH } from "../navigation/columns";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { useMobileSession } from "../session/MobileSessionContext";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { EmptyPlace } from "../ui/EmptyPlace";
import { ProviderMark } from "../ui/ProviderMark";
import { providerName } from "./usageWidgetSnapshot";
import { ListSection } from "../ui/NativeChrome";
import { statusInk } from "../ui/statusPresentation";
import { usageResetLabel, usageShareLabel } from "./usagePresentation";
import { PageScroll } from "../navigation/pageScroll";
import { ScreenBody } from "../navigation/ScreenBody";
import { mobileUsageWidget } from "./mobileUsageWidget";
import {
  hubSpokeLabel,
  readPairedComputerUsage,
  type ComputerUsage,
  type HubSpokeUsageEntry,
  type UsageAccountNames,
} from "./usageReads";
import { usageWidgetHostRead, type UsageWidgetHostRead } from "./usageWidget";
import { SegmentedControl } from "../ui/SegmentedControl";
import { UsageHistory } from "./UsageHistory";
import { USAGE_HISTORY_COPY } from "./usageHistoryCopy";
import { t, tParts, tShared } from "../language/translate";

const NEUTRAL_ACCOUNT_NAME = t("Provider account");

type UsageView = "limits" | "cost" | "tokens";

const VIEWS: ReadonlyArray<{ readonly id: UsageView; readonly label: string }> = [
  { id: "limits", label: USAGE_HISTORY_COPY.viewLimits },
  { id: "cost", label: USAGE_HISTORY_COPY.viewCost },
  { id: "tokens", label: USAGE_HISTORY_COPY.viewTokens },
];

/**
 * Plan usage for each provider account on each paired computer, and beside it
 * one computer's cost and tokens over time. Read-only.
 */
export function UsageScreen() {
  const [view, setView] = useState<UsageView>("limits");
  const [historyRefreshes, setHistoryRefreshes] = useState(0);
  const { colors, accentStyle } = useTheme();
  const { hosts, transportForHost } = useMobileSession();
  const [usage, setUsage] = useState<ReadonlyMap<string, ComputerUsage>>(new Map());
  const [hubSpokes, setHubSpokes] = useState<ReadonlyArray<HubSpokeUsageEntry>>([]);
  const [refreshing, setRefreshing] = useState(false);

  // Each read belongs to one generation: an answer from a read the screen has
  // since replaced (a reconnect, a pairing made again) is dropped, so a slow
  // old answer never overwrites a newer one.
  const generation = useRef(0);
  const [widget] = useState(mobileUsageWidget);
  const [widgetOn, setWidgetOn] = useState(false);
  // What the last complete load read, so turning the widget on writes at once.
  const lastReads = useRef<
    | {
        readonly hostIds: ReadonlyArray<string>;
        readonly reads: ReadonlyMap<string, UsageWidgetHostRead>;
      }
    | undefined
  >(undefined);
  const load = useCallback(
    async (refresh: boolean) => {
      generation.current += 1;
      const mine = generation.current;
      const directIds = new Set(hosts.map((host) => host.hostId));
      const collectedSpokes = new Map<string, HubSpokeUsageEntry>();
      const widgetReads = new Map<string, UsageWidgetHostRead>();
      // Each computer answers on its own, so a slow one holds up no other.
      await Promise.all(
        hosts.map(async (host) => {
          const answer = await readPairedComputerUsage({
            transport: transportForHost(host.hostId),
            hostLabel: host.label,
            refresh,
            skipMemberIds: directIds,
          });
          if (generation.current !== mine) return;
          setUsage((previous) => new Map(previous).set(host.hostId, answer.usage));
          const ownSpokes: HubSpokeUsageEntry[] = [];
          for (const spoke of answer.spokes ?? []) {
            if (collectedSpokes.has(spoke.memberId)) continue;
            collectedSpokes.set(spoke.memberId, spoke);
            ownSpokes.push(spoke);
          }
          widgetReads.set(
            host.hostId,
            usageWidgetHostRead(host.label, { usage: answer.usage, spokes: ownSpokes }),
          );
          if (answer.spokes !== undefined) setHubSpokes([...collectedSpokes.values()]);
        }),
      );
      if (generation.current !== mine) return;
      if (collectedSpokes.size === 0) setHubSpokes([]);
      const read = { hostIds: hosts.map((host) => host.hostId), reads: widgetReads };
      lastReads.current = read;
      await widget.publish(read);
    },
    [hosts, transportForHost, widget],
  );

  useEffect(() => {
    void load(false);
    return () => {
      generation.current += 1;
      lastReads.current = undefined;
    };
  }, [load]);

  useEffect(() => {
    if (!widget.supported) return;
    let live = true;
    void widget.isOn().then((on) => {
      if (live) setWidgetOn(on);
    });
    return () => {
      live = false;
    };
  }, [widget]);

  const changeWidget = useCallback(
    (on: boolean) => {
      setWidgetOn(on);
      void (async () => {
        await widget.setOn(on);
        if (on && lastReads.current !== undefined) await widget.publish(lastReads.current);
      })();
    },
    [widget],
  );

  const styles = useMemo(
    () =>
      StyleSheet.create({
        shell: { flex: 1 },
        body: { paddingTop: space.sm, paddingBottom: space.xl },
        note: {
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
          paddingHorizontal: space.md,
          paddingVertical: 12,
        },
        views: {
          width: "100%",
          maxWidth: STAGE_COLUMN_WIDTH,
          alignSelf: "center",
          paddingHorizontal: space.md,
          paddingBottom: space.md,
        },
        account: {
          paddingHorizontal: space.md,
          paddingVertical: space.sm,
          gap: space.sm,
        },
        accountRule: {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.hairline,
        },
        accountHeading: { flexDirection: "row", alignItems: "center", gap: space.sm },
        accountName: {
          flexShrink: 1,
          color: colors.textPrimary,
          fontSize: typography.rowLabel.fontSize,
          fontWeight: typography.rowLabel.fontWeight,
        },
        secondary: { color: colors.textSecondary, fontSize: typography.detail.fontSize },
        windowRow: { gap: 4 },
        windowHead: {
          flexDirection: "row",
          flexWrap: "wrap",
          justifyContent: "space-between",
          columnGap: space.sm,
        },
        windowName: { color: colors.textPrimary, fontSize: typography.detail.fontSize },
        widgetRow: {
          minHeight: 44,
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          paddingHorizontal: space.md,
          paddingVertical: space.xs,
        },
        widgetLabel: {
          flex: 1,
          color: colors.textPrimary,
          fontSize: typography.rowLabel.fontSize,
          fontWeight: typography.rowLabel.fontWeight,
        },
        track: {
          height: 6,
          borderRadius: radii.pill,
          overflow: "hidden",
          backgroundColor: colors.controlHover,
        },
      }),
    [colors],
  );

  const windowRow = (
    computerId: string,
    accountId: string,
    row: MobileUsageWindowRow,
    providerColor: string,
  ) => {
    // Only a reached limit asks for attention. A near limit keeps its provider's hue.
    const labelColor =
      row.level === "spent"
        ? statusInk("held", colors)
        : row.level === "near"
          ? colors.textStrong
          : colors.textSecondary;
    const resetLabel =
      row.resetsAt === undefined ? undefined : usageResetLabel(row.resetsAt, new Date());
    return (
      <View
        key={row.window}
        style={styles.windowRow}
        testID={`mobile-usage-window-${computerId}-${accountId}-${row.window}`}
      >
        <View style={styles.windowHead}>
          <Text style={styles.windowName}>
            {row.old === true ? `${tParts(row.name)} (${MOBILE_COPY.usageOld})` : tParts(row.name)}
          </Text>
          <Text style={[styles.windowName, { color: labelColor }]}>{usageShareLabel(row)}</Text>
        </View>
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={styles.track}
        >
          <View
            testID={`mobile-usage-bar-${computerId}-${accountId}-${row.window}`}
            style={{
              height: 6,
              width: `${Math.min(100, Math.max(0, row.usedPercent))}%`,
              borderRadius: radii.pill,
              backgroundColor: row.level === "spent" ? statusInk("held", colors) : providerColor,
              opacity: row.old === true ? 0.5 : 1,
            }}
          />
        </View>
        {resetLabel === undefined ? null : <Text style={styles.secondary}>{resetLabel}</Text>}
      </View>
    );
  };

  const accountBlock = (
    computerId: string,
    account: MobileUsageAccount,
    names: UsageAccountNames,
    last: boolean,
  ) => {
    const named = names.get(account.providerInstanceId);
    const driver = named?.driverKind;
    const provider = providerName(driver);
    const name = named?.displayName.trim();
    const title =
      !name || name === provider
        ? provider
        : provider === NEUTRAL_ACCOUNT_NAME
          ? name
          : `${provider} · ${name}`;
    const hue =
      driver === undefined || accentStyle === "mono"
        ? colors.textSecondary
        : (PROVIDER_USAGE_COLOR_FALLBACKS[driver] ??
          PROVIDER_GLYPH_COLOR_FALLBACKS[driver] ??
          colors.textSecondary);
    const renderWindow = (row: MobileUsageWindowRow) =>
      windowRow(computerId, account.providerInstanceId, row, hue);
    return (
      <View
        key={account.providerInstanceId}
        style={[styles.account, last ? null : styles.accountRule]}
        testID={`mobile-usage-account-${computerId}-${account.providerInstanceId}`}
      >
        <View style={styles.accountHeading}>
          {driver === undefined ? null : <ProviderMark driverKind={driver} size={18} />}
          <Text accessibilityRole="header" style={styles.accountName}>
            {formatScreenshotSafeLabel(title)}
          </Text>
        </View>
        {account.state === "windows" ? (
          account.rows.map(renderWindow)
        ) : account.state === "unavailable" ? (
          <Text style={styles.secondary}>{tShared(account.reason)}</Text>
        ) : (
          <>
            <Text style={styles.secondary}>{tShared(account.message)}</Text>
            {account.staleRows.map(renderWindow)}
          </>
        )}
      </View>
    );
  };

  return (
    <ScreenBody style={styles.shell} testID="mobile-usage">
      <ScreenHeader title={MOBILE_SCREEN_TITLES.usage} />
      <PageScroll
        contentContainerStyle={styles.body}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={
          <RefreshControl
            onRefresh={() => {
              if (view !== "limits") {
                // The history says itself how far its read has come.
                setHistoryRefreshes((value) => value + 1);
                return;
              }
              setRefreshing(true);
              void load(true).finally(() => setRefreshing(false));
            }}
            refreshing={refreshing}
            tintColor={colors.textSecondary}
          />
        }
      >
        <View style={styles.views}>
          <SegmentedControl<UsageView>
            onSelect={setView}
            optionTestID={(id) => `mobile-usage-view-${id}`}
            options={VIEWS}
            selected={view}
            testID="mobile-usage-view"
          />
        </View>
        {view === "limits" ? (
          <>
            {hosts.length === 0 ? (
              <View testID="mobile-usage-no-computer">
                <EmptyPlace icon="speedometer-outline" text={MOBILE_COPY.usageNoComputer} />
              </View>
            ) : (
              hosts.map((host) => {
                const computer = usage.get(host.hostId) ?? { status: "loading" as const };
                return (
                  <ListSection
                    key={host.hostId}
                    testID={`mobile-usage-computer-${host.hostId}`}
                    title={host.label}
                  >
                    {computer.status === "loading" ? (
                      <Text style={styles.note}>{MOBILE_COPY.usageLoading}</Text>
                    ) : computer.status === "refused" ? (
                      <Text style={styles.note}>{MOBILE_COPY.usageRefused}</Text>
                    ) : computer.status === "unavailable" ? (
                      <Text style={styles.note}>{tShared(computer.message)}</Text>
                    ) : computer.accounts.length === 0 ? (
                      <Text style={styles.note}>{MOBILE_COPY.usageNoAccounts}</Text>
                    ) : (
                      computer.accounts.map((account, index) =>
                        accountBlock(
                          host.hostId,
                          account,
                          computer.names,
                          index === computer.accounts.length - 1,
                        ),
                      )
                    )}
                  </ListSection>
                );
              })
            )}
            {hubSpokes.map((spoke) => {
              const spokeUsage = spoke.usage;
              return (
                <ListSection
                  key={`hub-spoke:${spoke.memberId}`}
                  testID={`mobile-usage-hub-spoke-${spoke.memberId}`}
                  title={hubSpokeLabel(spoke)}
                >
                  {spoke.stale ? (
                    <Text
                      style={styles.note}
                      testID={`mobile-usage-hub-spoke-stale-${spoke.memberId}`}
                    >
                      {t("Cached usage — this computer is currently disconnected.")}
                    </Text>
                  ) : null}
                  {spokeUsage.status === "loading" ? (
                    <Text style={styles.note}>{MOBILE_COPY.usageLoading}</Text>
                  ) : spokeUsage.status === "refused" ? (
                    <Text style={styles.note}>{MOBILE_COPY.usageRefused}</Text>
                  ) : spokeUsage.status === "unavailable" ? (
                    <Text style={styles.note}>{tShared(spokeUsage.message)}</Text>
                  ) : spokeUsage.accounts.length === 0 ? (
                    <Text style={styles.note}>{MOBILE_COPY.usageNoAccounts}</Text>
                  ) : (
                    spokeUsage.accounts.map((account, index) =>
                      accountBlock(
                        spoke.memberId,
                        account,
                        spokeUsage.names,
                        index === spokeUsage.accounts.length - 1,
                      ),
                    )
                  )}
                </ListSection>
              );
            })}
            {widget.supported ? (
              <ListSection
                footer={MOBILE_COPY.usageWidgetHint}
                testID="mobile-usage-widget"
                title={MOBILE_COPY.usageWidgetSection}
              >
                <View style={styles.widgetRow}>
                  <Text style={styles.widgetLabel}>{MOBILE_COPY.usageWidgetSwitch}</Text>
                  <ThemeSwitch
                    accessibilityLabel={MOBILE_COPY.usageWidgetSwitch}
                    onValueChange={changeWidget}
                    testID="mobile-usage-widget-switch"
                    value={widgetOn}
                  />
                </View>
              </ListSection>
            ) : null}
          </>
        ) : (
          <UsageHistory metric={view} refreshes={historyRefreshes} />
        )}
      </PageScroll>
    </ScreenBody>
  );
}
