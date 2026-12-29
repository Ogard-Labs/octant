import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import {
  readMobilePushStatus,
  type MobilePushStatusResult,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { space, useTheme } from "../../design-system";
import { ConnectStep, StepButton, StepLinks, StepNote } from "../connect/ConnectStep";
import { t, tShared } from "../language/translate";
import {
  enablePhoneNotifications,
  formatEnableRefusal,
  hostDeliveryBlock,
} from "./enablePhoneNotifications";
import type { LiveStatusPreferencesStore } from "./liveStatusPreferences";
import type { MobileNotificationPermissionPort } from "./notificationPermissionPort";
import { notificationServiceWords } from "./notificationServiceWords";
import type { PushRegistrationBook } from "./pushRegistrationBook";

export interface NotificationsQuestionComputer {
  readonly hostId: string;
  readonly label: string;
  readonly transport: MobileRemoteTransport;
  readonly deviceId: () => Promise<string | undefined>;
}

/** A computer that just came here connects and answers within seconds. After that it is not waited for. */
const ANSWERS_WITHIN_MS = 10_000;
const ASK_AGAIN_MS = 1_000;

/** Asks a computer again while it does not answer, and gives up on one that keeps silent. */
async function statusInTime(transport: MobileRemoteTransport): Promise<MobilePushStatusResult> {
  const until = Date.now() + ANSWERS_WITHIN_MS;
  for (;;) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const silence = new Promise<MobilePushStatusResult>((resolve) => {
      timer = setTimeout(() => resolve({ status: "unavailable" }), until - Date.now());
    });
    const status = await Promise.race([readMobilePushStatus(transport), silence]);
    clearTimeout(timer);
    if (status.status !== "unavailable" || Date.now() + ASK_AGAIN_MS >= until) return status;
    await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN_MS));
  }
}

export interface NotificationsQuestionProps {
  readonly computers: ReadonlyArray<NotificationsQuestionComputer>;
  readonly permission: MobileNotificationPermissionPort;
  readonly book: PushRegistrationBook;
  readonly preferences: Pick<LiveStatusPreferencesStore, "get">;
  readonly decisionsOnly: boolean;
  /** What brought the person here, above the question. */
  readonly note?: string | undefined;
  readonly onRegistrationChange?: (() => void) | undefined;
  /** Leads on, once it is answered or there is nothing to ask. */
  readonly onDone: () => void;
}

/**
 * The question both ways to a computer end on. One tap answers for every
 * computer that just came here, and the system asks only after that tap. It is
 * put only where a yes will work: for computers that can send to this phone, on
 * a phone that lets Octant notify. A person who said Not now, or turned them off
 * for a computer, is not asked again; Settings › Notifications keeps the choice.
 */
export function NotificationsQuestion(props: NotificationsQuestionProps) {
  const { book, computers, permission, preferences } = props;
  const { colors } = useTheme();
  // By computer, with the service that carries it; undefined while they are being asked.
  const [able, setAble] = useState<ReadonlyMap<string, string | undefined>>();
  const [on, setOn] = useState<ReadonlyArray<string>>([]);
  const [problem, setProblem] = useState<string>();
  const [phoneRefused, setPhoneRefused] = useState(false);
  const [busy, setBusy] = useState(false);
  const done = useRef(props.onDone);
  done.current = props.onDone;

  const none = computers.length === 0;
  useEffect(() => {
    if (!permission.available) {
      setAble(new Map());
      return;
    }
    if (none) {
      const timer = setTimeout(() => setAble((before) => before ?? new Map()), ANSWERS_WITHIN_MS);
      return () => clearTimeout(timer);
    }
    let live = true;
    const ask = async (): Promise<ReadonlyMap<string, string | undefined>> => {
      if (await book.declined()) return new Map();
      // An iPhone that said no never asks again. Android answers no before it was asked.
      if (permission.platform === "ios" && (await permission.getStatus()) === "denied") {
        return new Map();
      }
      const asked = new Set(
        (await book.list()).flatMap((entry) =>
          entry.forgetPending === true ? [] : [entry.hostId],
        ),
      );
      const found = await Promise.all(
        computers.map(async ({ hostId, transport }) => {
          if (asked.has(hostId)) return [];
          if ((await preferences.get(hostId)).offWithNotifications === true) return [];
          const status = await statusInTime(transport);
          if (hostDeliveryBlock(status, permission.platform) !== undefined) return [];
          const service =
            status.status === "ready" && status.push.status === "available"
              ? status.push.service
              : undefined;
          return [[hostId, service] as const];
        }),
      );
      return new Map(found.flat());
    };
    void ask()
      .catch(() => new Map<string, string | undefined>())
      .then((found) => {
        // What was offered here stays, on or not, while more computers come.
        if (live) setAble((before) => new Map([...(before ?? []), ...found]));
      });
    return () => {
      live = false;
    };
  }, [book, computers, none, permission, preferences]);

  const nothing = able !== undefined && able.size === 0;
  useEffect(() => {
    if (nothing) done.current();
  }, [nothing]);

  if (able === undefined || nothing) {
    return (
      <View
        accessibilityLabel={t("Checking notifications…")}
        accessible
        style={{ alignItems: "center", padding: space.lg }}
        testID="mobile-notifications-checking"
      >
        <ActivityIndicator color={colors.textSecondary} />
      </View>
    );
  }
  const offered = computers.filter(({ hostId }) => able.has(hostId));
  const left = offered.filter(({ hostId }) => !on.includes(hostId));
  // Each service hears of the phone once this is answered, so each is named with its computers.
  const services = [...new Set(left.map(({ hostId }) => able.get(hostId)))];
  const carried = services.map((service) => {
    const names = left.filter(({ hostId }) => able.get(hostId) === service);
    const words = [
      t`For ${names.map(({ label }) => label).join(", ")}.`,
      ...(service === undefined ? [] : [notificationServiceWords(service, permission)]),
    ];
    return words.join(services.length === 1 ? "\n" : " ");
  });

  const turnOn = async (): Promise<void> => {
    setBusy(true);
    setProblem(undefined);
    let missed = false;
    for (const { deviceId, hostId, label, transport } of left) {
      const lifecycleCancelled = book.lifecycle?.watch?.(hostId) ?? (() => false);
      const hostGeneration = book.getHostGeneration?.(hostId);
      if (book.isHostRemoving?.(hostId) === true) continue;
      const resolvedDeviceId = await deviceId().catch(() => undefined);
      if (
        lifecycleCancelled() ||
        book.isHostRemoving?.(hostId) === true ||
        (hostGeneration !== undefined &&
          book.getHostGeneration !== undefined &&
          book.getHostGeneration(hostId) !== hostGeneration)
      ) {
        continue;
      }
      const result = await enablePhoneNotifications({
        transport,
        deviceId: resolvedDeviceId,
        permission,
        book,
        decisionsOnly: props.decisionsOnly,
      }).catch(() => ({ status: "refused", reason: "host-unreachable" }) as const);
      if (result.status === "registered") setOn((before) => [...before, hostId]);
      if (result.status !== "refused") continue;
      missed = true;
      setProblem(formatEnableRefusal(result.reason, label));
      // The phone itself said no, so the other computers would hear the same.
      if (result.reason === "permission-denied") {
        await book.decline().catch(() => undefined);
        setPhoneRefused(true);
        break;
      }
    }
    props.onRegistrationChange?.();
    setBusy(false);
    if (!missed) done.current();
  };
  const notNow = async (): Promise<void> => {
    await book.decline().catch(() => undefined);
    done.current();
  };
  if (phoneRefused) {
    return (
      <ConnectStep
        body={tShared(problem ?? "")}
        testID="mobile-notifications-question"
        title={t("Notifications are off")}
      >
        <StepButton
          label={t("Continue")}
          onPress={() => done.current()}
          testID="mobile-notifications-continue"
        />
      </ConnectStep>
    );
  }
  return (
    <ConnectStep
      body={
        props.decisionsOnly
          ? t("Hear when a thread waits for your decision. Your focus is set to decisions only.")
          : t("Hear when a thread finishes, fails or waits for you.")
      }
      note={problem ?? props.note}
      testID="mobile-notifications-question"
      title={t("Turn on notifications?")}
    >
      <StepNote
        words={[...carried, t("You can change this in Settings › Notifications.")].join("\n")}
      />
      <StepButton
        busy={busy}
        label={t("Turn on notifications")}
        onPress={() => void turnOn()}
        testID="mobile-notifications-turn-on"
      />
      <StepLinks
        disabled={busy}
        links={[
          // With some already on, what is left is to go on without the rest.
          on.length > 0
            ? {
                label: t("Continue"),
                onPress: () => done.current(),
                testID: "mobile-notifications-continue",
              }
            : {
                label: t("Not now"),
                onPress: () => void notNow(),
                testID: "mobile-notifications-not-now",
              },
        ]}
      />
    </ConnectStep>
  );
}
