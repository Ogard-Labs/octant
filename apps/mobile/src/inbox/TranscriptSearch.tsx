import { useEffect, useState, useRef } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import {
  searchMobileTranscripts,
  type MobileTranscriptSearch,
  type MobileRemoteTransport,
  type MobileTranscriptHit,
} from "@octant/client-runtime";
import { space, typography, useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { useMobileSession } from "../session/MobileSessionContext";
import { Text } from "../ui/Text";
import { t } from "../language/translate";

interface SearchAnswer {
  readonly text: string;
  readonly result: MobileTranscriptSearch;
}

export function useTranscriptSearch(query: string, scope?: ReadonlySet<string>) {
  const { hosts, transports, resumeHost } = useMobileSession();
  const text = query.trim();
  const request =
    text.length < 2
      ? []
      : hosts
          .filter(({ hostId }) => !scope || scope.has(hostId))
          .map(({ hostId }) => ({
            hostId,
            transport: transports.find((t) => t.hostId === hostId),
          }));
  const [answers, setAnswers] = useState<ReadonlyMap<MobileRemoteTransport, SearchAnswer>>(
    new Map(),
  );
  const active = useRef(new Map<MobileRemoteTransport, { text: string; stop: () => void }>());
  function begin(transport: MobileRemoteTransport, delay: number) {
    const controller = new AbortController();
    const run = () => {
      void searchMobileTranscripts(transport, text, controller.signal).then((result) => {
        if (!controller.signal.aborted)
          setAnswers((previous) => new Map(previous).set(transport, { text, result }));
      });
    };
    const timer = delay ? setTimeout(run, delay) : undefined;
    if (!delay) run();
    active.current.set(transport, {
      text,
      stop: () => {
        clearTimeout(timer);
        controller.abort();
      },
    });
  }
  // An offline computer returning changes the transport array. Keep answers
  // and in-flight reads from every computer whose own connection is unchanged.
  useEffect(() => {
    const current = active.current;
    return () => {
      for (const search of current.values()) search.stop();
      current.clear();
    };
  }, []);
  useEffect(() => {
    const current = active.current;
    for (const [transport, search] of current) {
      if (search.text === text && request.some((entry) => entry.transport === transport)) continue;
      search.stop();
      current.delete(transport);
    }
    for (const { transport } of request)
      if (transport && !current.has(transport)) begin(transport, 300);
    if ([...answers].some(([transport, answer]) => !current.has(transport) || answer.text !== text))
      setAnswers(
        new Map(
          [...answers].filter(
            ([transport, answer]) => current.has(transport) && answer.text === text,
          ),
        ),
      );
  });
  const hits: MobileTranscriptHit[] = [];
  const unavailable: string[] = [];
  let pending = 0,
    truncated = false;
  for (const { hostId, transport } of request) {
    const saved = transport && answers.get(transport);
    const answer = saved?.text === text ? saved.result : undefined;
    if (!transport) unavailable.push(hostId);
    else if (!answer) pending++;
    else if (answer.status === "unavailable") unavailable.push(hostId);
    else {
      hits.push(...answer.hits);
      truncated ||= answer.truncated;
    }
  }
  return {
    hits,
    pending,
    truncated,
    unavailable,
    total: request.length,
    retry: (id: string) => {
      const host = hosts.find((h) => h.hostId === id);
      const target = request.find((entry) => entry.hostId === id);
      if (!host || !target) return;
      const { transport } = target;
      if (!transport) return resumeHost(host.origin);
      active.current.get(transport)?.stop();
      setAnswers((previous) => {
        const next = new Map(previous);
        next.delete(transport);
        return next;
      });
      begin(transport, 0);
    },
  };
}

export function SearchProgress({
  search,
  label,
}: {
  readonly search: ReturnType<typeof useTranscriptSearch>;
  readonly label: (hostId: string) => string;
}) {
  const { colors } = useTheme();
  const { pending, unavailable, truncated, total } = search;
  if (!pending && !unavailable.length && !truncated) return null;
  const count = total - pending - unavailable.length;
  const parts = [
    pending ? t("Searching messages…") : undefined,
    total > 1 || unavailable.length ? t`${count} of ${total} searched` : undefined,
    truncated ? t("More matches available. Narrow your search.") : undefined,
  ].filter(Boolean);
  return (
    <View style={styles.container}>
      <Text
        accessibilityLiveRegion="polite"
        style={[styles.text, { color: colors.textSecondary }]}
        testID="mobile-search-progress"
      >
        {parts.join(" · ")}
      </Text>
      {unavailable.map((id) => (
        <Pressable
          key={id}
          onPress={() => search.retry(id)}
          accessibilityRole="button"
          style={styles.retry}
          testID={`mobile-search-retry-${id}`}
        >
          <Text style={[styles.text, { color: colors.textSecondary, flex: 1 }]}>
            {t`${formatScreenshotSafeLabel(label(id))} · Unavailable`}
          </Text>
          <Text style={[styles.text, { color: colors.accent }]}>{t("Retry")}</Text>
        </Pressable>
      ))}
    </View>
  );
}
const styles = StyleSheet.create({
  container: { paddingHorizontal: space.lg, paddingVertical: space.sm },
  text: { fontSize: typography.detail.fontSize },
  retry: { flexDirection: "row", alignItems: "center", minHeight: 48, gap: space.sm },
});
