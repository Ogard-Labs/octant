import {
  fetchMobilePushDeliveries,
  readMobilePushStatus,
  type MobileInboxRow,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { RemotePushDeliveryItemV1, RemotePushNotificationKind } from "@octant/contracts";
import { TASK_UPDATE_TITLE } from "@octant/domain/push-notification-policy";
import {
  formatEnableRefusal,
  hostDeliveryBlock,
  type EnablePhoneNotificationsRefusalReason,
} from "../notifications/enablePhoneNotifications";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { t, tShared } from "../language/translate";

export interface RecentNotificationHostNotice {
  readonly hostId: string;
  readonly hostLabel: string;
  readonly kind: "push-unavailable" | "stale-or-unreachable" | "update-host";
  readonly message: string;
}

export interface RecentNotificationRow {
  readonly id: string;
  readonly hostId: string;
  readonly hostLabel: string;
  readonly threadId: string;
  readonly kind: RemotePushNotificationKind;
  readonly kindLabel: string;
  /**
   * Thread title resolved strictly from the phone's own session rows, never
   * from push text. Undefined when the phone can no longer open the thread.
   */
  readonly title: string;
  readonly available: boolean;
  readonly row?: MobileInboxRow;
  readonly recordedAt: string;
}

export interface RecentNotificationsSnapshot {
  readonly rows: ReadonlyArray<RecentNotificationRow>;
  readonly notices: ReadonlyArray<RecentNotificationHostNotice>;
}

const KIND_LABELS: Readonly<Record<RemotePushNotificationKind, string>> = {
  "approval-needed": t("Approval needed"),
  waiting: t("Waiting for you"),
  failure: t("Thread failed"),
  completion: t("Thread completed"),
};

export const RECENT_NOTIFICATION_UNAVAILABLE_TITLE = t("No longer available");

export function recentNotificationKindLabel(kind: RemotePushNotificationKind): string {
  return KIND_LABELS[kind];
}

export interface RecentNotificationHostInput {
  readonly hostId: string;
  readonly hostLabel: string;
  readonly deliveries: ReadonlyArray<RemotePushDeliveryItemV1>;
  readonly state: "loaded" | "push-unavailable" | "stale-or-unreachable" | "update-host";
  /** What stands between a computer that cannot send and this phone. */
  readonly blocked?: EnablePhoneNotificationsRefusalReason;
}

/**
 * Merges recent push delivery receipts across all paired computers newest
 * first, resolving each row's title strictly from the phone's own session
 * threads (`knownRows`) and marking threads the phone can no longer open as
 * `"No longer available"`.
 */
export function buildRecentNotificationsSnapshot(input: {
  readonly hosts: ReadonlyArray<RecentNotificationHostInput>;
  readonly knownRows: ReadonlyArray<MobileInboxRow>;
}): RecentNotificationsSnapshot {
  const byHostAndThread = new Map<string, MobileInboxRow>();
  for (const row of input.knownRows) {
    byHostAndThread.set(`${row.hostId}\0${row.threadId}`, row);
  }

  const notices: Array<RecentNotificationHostNotice> = [];
  const rows: Array<RecentNotificationRow> = [];

  for (const host of input.hosts) {
    if (host.state === "push-unavailable") {
      notices.push({
        hostId: host.hostId,
        hostLabel: host.hostLabel,
        kind: "push-unavailable",
        message: formatEnableRefusal(host.blocked ?? "host-push-off", host.hostLabel),
      });
    } else if (host.state === "stale-or-unreachable") {
      notices.push({
        hostId: host.hostId,
        hostLabel: host.hostLabel,
        kind: "stale-or-unreachable",
        message: t`${host.hostLabel} could not be reached for recent notifications.`,
      });
    } else if (host.state === "update-host") {
      notices.push({
        hostId: host.hostId,
        hostLabel: host.hostLabel,
        kind: "update-host",
        message: t`Update Octant on ${host.hostLabel} to see recent notifications.`,
      });
    }

    host.deliveries.forEach((delivery, index) => {
      const matched = byHostAndThread.get(`${host.hostId}\0${delivery.threadId}`);
      rows.push({
        id: `${host.hostId}:${delivery.threadId}:${delivery.kind}:${delivery.recordedAt}:${index}`,
        hostId: host.hostId,
        hostLabel: host.hostLabel,
        threadId: delivery.threadId,
        kind: delivery.kind,
        kindLabel: delivery.taskUpdate
          ? tShared(TASK_UPDATE_TITLE[delivery.taskUpdate])
          : recentNotificationKindLabel(delivery.kind),
        title:
          matched === undefined
            ? RECENT_NOTIFICATION_UNAVAILABLE_TITLE
            : formatScreenshotSafeLabel(matched.title),
        available: matched !== undefined,
        ...(matched === undefined ? {} : { row: matched }),
        recordedAt: String(delivery.recordedAt),
      });
    });
  }

  rows.sort((left, right) => right.recordedAt.localeCompare(left.recordedAt));
  return { rows, notices };
}

/**
 * Fetches recent notifications and push availability from every connected
 * computer, plus marks paired computers that have no live transport (stale or
 * unreachable).
 */
export async function fetchAllHostsRecentNotifications(input: {
  readonly hosts: ReadonlyArray<{ readonly hostId: string; readonly label: string }>;
  readonly transports: ReadonlyArray<MobileRemoteTransport>;
  readonly platform: "ios" | "android";
}): Promise<ReadonlyArray<RecentNotificationHostInput>> {
  const transportByHost = new Map(
    input.transports.map((transport) => [transport.hostId, transport]),
  );

  return Promise.all(
    input.hosts.map(async (host): Promise<RecentNotificationHostInput> => {
      const transport = transportByHost.get(host.hostId);
      if (transport === undefined) {
        return {
          hostId: host.hostId,
          hostLabel: host.label,
          deliveries: [],
          state: "stale-or-unreachable",
        };
      }
      const [deliveriesResult, statusResult] = await Promise.all([
        fetchMobilePushDeliveries(transport),
        readMobilePushStatus(transport),
      ]);
      if (deliveriesResult.status === "update-host" || statusResult.status === "update-host") {
        return {
          hostId: host.hostId,
          hostLabel: host.label,
          deliveries: [],
          state: "update-host",
        };
      }
      if (deliveriesResult.status !== "loaded") {
        return {
          hostId: host.hostId,
          hostLabel: host.label,
          deliveries: [],
          state: "stale-or-unreachable",
        };
      }
      const blocked =
        statusResult.status === "ready"
          ? hostDeliveryBlock(statusResult, input.platform)
          : undefined;
      return {
        hostId: host.hostId,
        hostLabel: host.label,
        deliveries: deliveriesResult.deliveries,
        ...(blocked === undefined ? { state: "loaded" } : { state: "push-unavailable", blocked }),
      };
    }),
  );
}

/** Concise relative timestamp for a recent notification row. */
export function formatNotificationAge(recordedAt: string, nowMs: number = Date.now()): string {
  const thenMs = Date.parse(recordedAt);
  if (!Number.isFinite(thenMs)) return "";
  const deltaSeconds = Math.max(0, Math.floor((nowMs - thenMs) / 1_000));
  if (deltaSeconds < 60) return t("Just now");
  const minutes = Math.floor(deltaSeconds / 60);
  if (minutes < 60) return t`${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t`${hours}h ago`;
  const days = Math.floor(hours / 24);
  return t`${days}d ago`;
}
