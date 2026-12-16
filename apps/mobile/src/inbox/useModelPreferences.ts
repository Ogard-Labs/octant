import { useEffect, useState, useCallback, useRef } from "react";
import { createExpoSecureStringStorage } from "../hosts/expoSecureStorage";
import { sealedFile } from "../outbox/sealedFile";
import { createSealedText } from "../outbox/sealedText";
import type { KeptPairing } from "./keptThreads";

interface Choices {
  readonly favorites: ReadonlyArray<string>;
  readonly recent: ReadonlyArray<string>;
}
export interface ModelPreferences extends Choices {
  readonly toggle: (id: string) => void;
  readonly record: (id: string) => void;
  readonly temporary?: boolean;
}

type Saved = Readonly<Record<string, Choices>>;
let file: ReturnType<typeof createSealedText> | undefined;
function preferencesFile() {
  return (file ??= createSealedText({
    crypto: globalThis.crypto,
    storage: createExpoSecureStringStorage(),
    file: sealedFile("models.v1.sealed"),
    keyName: "octant.models.key.v1",
  }));
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isModelIds(v: unknown): v is ReadonlyArray<string> {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

const empty: Choices = { favorites: [], recent: [] };
const key = (host: KeptPairing) =>
  JSON.stringify([host.hostId, host.hostKeyFingerprint, host.keyId]);

/** Only explicit picks count. An account may advertise the same model as another one. */
export function useModelPreferences(
  pairings: ReadonlyArray<KeptPairing> | undefined,
  live: boolean,
) {
  const [saved, setSaved] = useState<Saved>();
  const [temporary, setTemporary] = useState(false);
  const persisted = useRef<Saved>(undefined);
  useEffect(() => {
    if (!live) return;
    let current = true;
    async function read() {
      try {
        const text = await preferencesFile().load();
        if (!current) return;
        const parsed: unknown = text === null ? {} : JSON.parse(text);
        const valid: Record<string, Choices> = {};
        if (isRecord(parsed)) {
          for (const [id, value] of Object.entries(parsed)) {
            if (isRecord(value) && isModelIds(value.favorites) && isModelIds(value.recent))
              valid[id] = { favorites: value.favorites, recent: value.recent.slice(0, 5) };
          }
        }
        persisted.current = valid;
        setSaved(valid);
      } catch {
        // Never replace a file we could not read with a new, empty history.
        if (current) {
          setTemporary(true);
          setSaved({});
        }
      }
    }
    void read();
    return () => {
      current = false;
    };
  }, [live]);

  useEffect(() => {
    if (!saved || !pairings) return;
    const allowed = new Set(pairings.map(key));
    const kept = Object.entries(saved).filter(([id]) => allowed.has(id));
    if (kept.length !== Object.keys(saved).length) {
      setSaved(Object.fromEntries(kept));
      return;
    }
    if (live && !temporary && persisted.current !== saved) {
      persisted.current = saved;
      void preferencesFile()
        .keep(kept.length ? JSON.stringify(saved) : undefined)
        .catch(() => setTemporary(true));
    }
  }, [saved, pairings, live, temporary]);

  return useCallback(
    (hostId: string | undefined): ModelPreferences | undefined => {
      const host = pairings?.find((h) => h.hostId === hostId);
      if (!host || (live && !saved)) return undefined;
      const id = key(host);
      function update(change: (current: Choices) => Choices) {
        setSaved((previous) => ({ ...previous, [id]: change(previous?.[id] ?? empty) }));
      }
      return {
        ...(saved?.[id] ?? empty),
        temporary,
        toggle: (model) =>
          update(({ favorites, recent }) => ({
            favorites: favorites.includes(model)
              ? favorites.filter((m) => m !== model)
              : [...favorites, model],
            recent,
          })),
        record: (model) =>
          update(({ favorites, recent }) => ({
            favorites,
            recent: [model, ...recent.filter((m) => m !== model)].slice(0, 5),
          })),
      };
    },
    [pairings, live, saved, temporary],
  );
}
