import { useCallback, useEffect, useRef, useState } from "react";
import type {
  MobileInboxRow,
  MobileRemoteTransport,
  RemoteSessionStanding,
} from "@octant/client-runtime";
import { createExpoSecureStringStorage } from "../hosts/expoSecureStorage";
import { sealedFile } from "../outbox/sealedFile";
import { createSealedText } from "../outbox/sealedText";
import { reusableText, type ComposerInserts } from "../ui/composerInserts";
import type { KeptPairing } from "./keptThreads";

type Saved = Readonly<Record<string, ReadonlyArray<string>>>;
const key = (host: KeptPairing) =>
  JSON.stringify([host.hostId, host.hostKeyFingerprint, host.keyId]);

let file: ReturnType<typeof createSealedText> | undefined;
function snippetsFile() {
  return (file ??= createSealedText({
    crypto: globalThis.crypto,
    storage: createExpoSecureStringStorage(),
    file: sealedFile("snippets.v1.sealed"),
    keyName: "octant.snippets.key.v1",
  }));
}

function isSaved(value: unknown): value is Saved {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every(
      (list) =>
        Array.isArray(list) && list.every((text) => typeof text === "string" && reusableText(text)),
    )
  );
}

/** Snippets belong to this pairing, never to another phone key or a replacement computer. */
export function useComposerInserts(
  pairings: ReadonlyArray<KeptPairing> | undefined,
  live: boolean,
  rows: ReadonlyArray<MobileInboxRow>,
  currentLists: ReadonlyMap<MobileRemoteTransport, number>,
) {
  const [keptSnippets, setKeptSnippets] = useState<Saved>();
  const [samples, setSamples] = useState<Saved | undefined>({});
  // A sent or queued reference can keep the name just picked, even on a
  // linked computer. Keep only display labels, never a catalog or a draft.
  const [labels, setLabels] = useState<ReadonlyMap<string, ReadonlyMap<string, string>>>(
    () => new Map(),
  );
  useEffect(() => {
    const allowed = new Set(live ? pairings?.map(key) : []);
    setLabels((before) => {
      const kept = new Map([...before].filter(([id]) => allowed.has(id)));
      return kept.size === before.size ? before : kept;
    });
  }, [live, pairings]);
  const saved = live ? keptSnippets : samples;
  const setSaved = live ? setKeptSnippets : setSamples;
  const persisted = useRef<Saved>(undefined);
  useEffect(() => {
    if (!live) {
      setKeptSnippets(undefined);
      return;
    }
    let current = true;
    void snippetsFile()
      .load()
      .then((text) => {
        if (!current) return;
        const parsed: unknown = text === null ? {} : JSON.parse(text);
        if (!isSaved(parsed)) return;
        persisted.current = parsed;
        setKeptSnippets(parsed);
      })
      .catch(() => {
        // Leave a file we could not read intact. Other insert choices still work.
      });
    return () => {
      current = false;
    };
  }, [live]);

  useEffect(() => {
    if (!saved || !pairings) return;
    const allowed = new Set(pairings.map(key));
    const kept = Object.entries(saved).filter(([id, words]) => allowed.has(id) && words.length > 0);
    if (kept.length !== Object.keys(saved).length) {
      setSaved(Object.fromEntries(kept));
      return;
    }
    if (!live || persisted.current === saved) return;
    persisted.current = saved;
    void snippetsFile()
      .keep(kept.length ? JSON.stringify(saved) : undefined)
      .catch(() => {
        if (persisted.current === saved) setSaved(undefined);
      });
  }, [saved, pairings, live, setSaved]);

  return useCallback(
    (
      transport: MobileRemoteTransport | undefined,
      standing: RemoteSessionStanding | undefined,
      thread?: ComposerInserts["thread"],
      focus?: { readonly rows: ReadonlyArray<MobileInboxRow>; readonly restricted: boolean },
    ): ComposerInserts | undefined => {
      if (
        !transport ||
        !standing?.actsAsHostPerson ||
        (standing.accessLevel !== undefined && standing.accessLevel !== "full")
      )
        return undefined;
      const host = pairings?.find((entry) => entry.hostId === transport.hostId);
      if (!host) return undefined;
      const pairingKey = key(host);
      return {
        transport,
        pairingKey,
        demo: !live,
        agentLabels: live ? labels.get(pairingKey) : undefined,
        rememberAgentLabel: (reference, shown) => {
          if (!live) return;
          setLabels((before) => {
            const recent = new Map(before.get(pairingKey));
            recent.delete(reference);
            recent.set(reference, shown);
            const oldest = recent.keys().next();
            if (recent.size > 64 && !oldest.done) recent.delete(oldest.value);
            return new Map(before).set(pairingKey, recent);
          });
        },
        rows: !live || currentLists.has(transport) ? (focus?.rows ?? rows) : [],
        restricted: focus?.restricted ?? false,
        ...(thread ? { thread } : {}),
        snippets: saved && (saved[pairingKey] ?? []),
        changeSnippet: (original, next) => {
          if (next !== undefined && !reusableText(next)) return;
          setSaved((before) => {
            if (!before) return before;
            const list = before[pairingKey] ?? [];
            if (original !== undefined && !list.includes(original)) return before;
            const others = list.filter((entry) => entry !== original && entry !== next);
            return { ...before, [pairingKey]: next === undefined ? others : [next, ...others] };
          });
        },
      };
    },
    [pairings, live, rows, currentLists, saved, setSaved, labels],
  );
}
