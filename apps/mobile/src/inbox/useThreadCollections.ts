import { useEffect, useMemo, useState } from "react";
import { createExpoSecureStringStorage } from "../hosts/expoSecureStorage";
import { sealedFile } from "../outbox/sealedFile";
import { createSealedText } from "../outbox/sealedText";
import { useMobileSession } from "../session/MobileSessionContext";
import {
  restoreCollections,
  stillPaired,
  type BoundCollection,
  type ThreadCollection,
} from "./threadCollections";
import { t } from "../language/translate";

let file: ReturnType<typeof createSealedText> | undefined;
function collectionFile() {
  return (file ??= createSealedText({
    crypto: globalThis.crypto,
    storage: createExpoSecureStringStorage(),
    file: sealedFile("collections.v1.sealed"),
    keyName: "octant.collections.key.v1",
  }));
}

export function useThreadCollections() {
  const { hosts, hostsLoaded, hostsError, health, environment } = useMobileSession();
  const live = environment.kind === "live";
  const ready = hostsLoaded && hostsError === undefined;
  const pairings = useMemo(
    () =>
      hosts.filter((h) => !health.some((s) => s.hostId === h.hostId && s.kind === "unauthorized")),
    [hosts, health],
  );
  const [saved, setSaved] = useState<ReadonlyArray<BoundCollection>>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!ready || saved !== undefined) return;
    let active = true;
    async function load() {
      try {
        const text = live ? await collectionFile().load() : null;
        const kept = restoreCollections(text, pairings);
        if (!active) return;
        if (text && JSON.stringify(kept) !== text)
          await collectionFile().keep(kept.length ? JSON.stringify(kept) : undefined);
        if (active) setSaved(kept);
      } catch {
        if (active) setFailed(true);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [live, ready, pairings, saved]);

  const collections = useMemo(
    () => (ready ? (saved?.filter((c) => stillPaired(c, pairings)) ?? []) : []),
    [ready, saved, pairings],
  );
  useEffect(() => {
    if (!ready || !saved || collections.length === saved.length) return;
    setSaved(collections);
    if (live)
      void collectionFile()
        .keep(collections.length ? JSON.stringify(collections) : undefined)
        .catch(() => setFailed(true));
  }, [ready, saved, collections, live]);

  async function saveCollections(next: ReadonlyArray<ThreadCollection>) {
    if (!ready || !saved) throw new Error(t("Waiting for the list of computers."));
    const bound = next.map((c) => ({
      ...c,
      members: c.members.map(({ hostId, filterId }) => {
        const host = pairings.find((h) => h.hostId === hostId);
        if (!host) throw new Error(t("Computer unavailable"));
        return { hostId, filterId, keyId: host.keyId, hostKeyFingerprint: host.hostKeyFingerprint };
      }),
    }));
    if (live) await collectionFile().keep(bound.length ? JSON.stringify(bound) : undefined);
    setSaved(bound);
    setFailed(false);
  }
  return {
    collections,
    saveCollections,
    collectionsReady: ready && saved !== undefined,
    collectionsFailed: failed,
  };
}
