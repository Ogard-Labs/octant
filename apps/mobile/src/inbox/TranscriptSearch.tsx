import { useEffect, useMemo, useState, useRef } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import {
  searchMobileTranscripts,
  type MobileTranscriptSearch,
  type MobileTranscriptHit,
} from "@octant/client-runtime";
import { space, typography, useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { useMobileSession } from "../session/MobileSessionContext";
import { Text } from "../ui/Text";

type Answer = MobileTranscriptSearch | "searching";

export function useTranscriptSearch(query: string, scope?: ReadonlySet<string>) {
  const { hosts, transports, resumeHost } = useMobileSession();
  const text = query.trim();
  const ids = JSON.stringify(
    hosts.filter((h) => !scope || scope.has(h.hostId)).map((h) => h.hostId),
  );
  // Discard the previous term's snippets during the debounce, and anything from
  // a transport that has since been replaced, even before effect cleanup runs.
  const request = useMemo(() => {
    const eligible: ReadonlyArray<string> = JSON.parse(ids);
    return text.length < 2
      ? []
      : eligible.map((hostId) => ({
          hostId,
          transport: transports.find((t) => t.hostId === hostId),
        }));
  }, [text, ids, transports]);
  const [results, setResults] = useState<{
    request: typeof request;
    answers: ReadonlyMap<string, Answer>;
  }>();
  const retry = useRef<((id: string) => void) | undefined>(undefined);
  useEffect(() => {
    if (!request.length) {
      setResults(undefined);
      return;
    }
    const controller = new AbortController();
    const update = (id: string, answer: Answer) => {
      if (controller.signal.aborted) return;
      setResults((prev) => ({
        request,
        answers: new Map(prev?.request === request ? prev.answers : []).set(id, answer),
      }));
    };
    const run = ({ hostId, transport }: (typeof request)[number]) => {
      if (!transport) return;
      void searchMobileTranscripts(transport, text, controller.signal).then((result) =>
        update(hostId, result),
      );
    };
    const timer = setTimeout(() => request.forEach(run), 300);
    retry.current = (id: string) => {
      const entry = request.find((r) => r.hostId === id);
      if (!entry?.transport || controller.signal.aborted) return;
      update(id, "searching");
      run(entry);
    };
    return () => {
      clearTimeout(timer);
      controller.abort();
      retry.current = undefined;
    };
  }, [request, text]);
  const hits: MobileTranscriptHit[] = [];
  const unavailable: string[] = [];
  let pending = 0,
    truncated = false;
  for (const { hostId, transport } of request) {
    const answer = results?.request === request ? results.answers.get(hostId) : undefined;
    if (!transport) unavailable.push(hostId);
    else if (!answer || answer === "searching") pending++;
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
      if (host && !transports.some((t) => t.hostId === id)) resumeHost(host.origin);
      else retry.current?.(id);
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
    pending ? "Searching messages…" : undefined,
    total > 1 || unavailable.length ? `${count} of ${total} searched` : undefined,
    truncated ? "More matches available. Narrow your search." : undefined,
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
            {formatScreenshotSafeLabel(label(id))} · Unavailable
          </Text>
          <Text style={[styles.text, { color: colors.accent }]}>Retry</Text>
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
