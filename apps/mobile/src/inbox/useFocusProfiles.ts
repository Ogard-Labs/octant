import { useEffect, useMemo, useState } from "react";
import { Schema } from "effect";
import type { MobileThreadViews } from "@octant/contracts";
import { createExpoSecureStringStorage } from "../hosts/expoSecureStorage";
import { mobileNotificationPort } from "../notifications/mobileNotificationPort";
import { mobilePushRegistrationBook } from "../notifications/mobilePushRegistrationBook";
import { usePhoneNotificationRotation } from "../notifications/usePhoneNotificationRotation";
import { useMobileSession } from "../session/MobileSessionContext";
import { useMobileThreads } from "./MobileThreadsContext";
import { mobileThreadShelf } from "./threadArrangement";
import { collectionRows, type ThreadCollection } from "./threadCollections";
import { t } from "../language/translate";

const KEY = "octant.mobile.focus.v1";
const preferences = Schema.Struct({
  collectionId: Schema.NullOr(Schema.String),
  decisionsOnly: Schema.Boolean,
});
const profiles = Schema.Struct({
  active: Schema.Literals(["personal", "work", "urgent"]),
  personal: preferences,
  work: preferences,
  urgent: preferences,
});
type Profiles = typeof profiles.Type;
const defaults: Profiles = {
  active: "personal",
  personal: { collectionId: null, decisionsOnly: false },
  work: { collectionId: null, decisionsOnly: false },
  urgent: { collectionId: null, decisionsOnly: true },
};

export function useFocusProfiles(
  collections: ReadonlyArray<ThreadCollection>,
  views: ReadonlyMap<string, MobileThreadViews>,
) {
  const {
    environment,
    hostsLoaded,
    hostsError,
    hosts,
    health,
    deviceKeyStore,
    transports,
    transportForHost,
  } = useMobileSession();
  const { rows } = useMobileThreads();
  const live = environment.kind === "live";
  const storage = useMemo(() => (live ? createExpoSecureStringStorage() : undefined), [live]);
  const [saved, setSaved] = useState<Profiles>();
  // The navigation stack remounts when the phone unfolds.
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    async function load() {
      try {
        const text = await storage?.getItem(KEY);
        const next = text ? Schema.decodeUnknownSync(profiles)(JSON.parse(text)) : defaults;
        if (current) setSaved(next);
      } catch {
        if (current) setError(t("Couldn’t read focus profiles on this phone."));
      }
    }
    void load();
    return () => {
      current = false;
    };
  }, [storage, retry]);
  async function save(next: Profiles) {
    if (!saved || saving) return;
    setSaving(true);
    setError(undefined);
    try {
      await storage?.setItem(KEY, JSON.stringify(next));
      setSaved(next);
    } catch {
      setError(t("Couldn’t save this focus. Your previous choices still apply."));
    } finally {
      setSaving(false);
    }
  }
  const state = saved ?? defaults;
  const { active } = state;
  const decisionsOnly = active === "urgent" || state[active].decisionsOnly;
  const collectionId = state[active].collectionId ?? undefined;
  const collection = collections.find((item) => item.id === collectionId);
  const ready = saved !== undefined;
  const notifications = usePhoneNotificationRotation({
    enabled: live && ready && hostsLoaded && hostsError === undefined,
    book: mobilePushRegistrationBook(),
    permission: mobileNotificationPort,
    decisionsOnly,
    transports,
    transportForHost: (id) =>
      health.some((entry) => entry.hostId === id && entry.kind === "ready")
        ? transportForHost(id)
        : undefined,
    deviceIdForHost: async (id) => {
      const host = hosts.find((h) => h.hostId === id);
      if (!host) return undefined;
      const key = await deviceKeyStore.findByOrigin(host.origin);
      return key?.hostId === id &&
        key.keyId === host.keyId &&
        key.hostKeyFingerprint === host.hostKeyFingerprint
        ? key.deviceId
        : undefined;
    },
  });
  const focused = useMemo(() => {
    if (!ready) return [];
    const scoped = collectionId === undefined ? rows : collectionRows(rows, collection, views);
    if (active !== "urgent") return scoped;
    const now = new Date();
    return scoped.filter(
      (row) =>
        (row.waitingAsk !== undefined || row.live === "needs-input") &&
        row.status !== "archived" &&
        mobileThreadShelf(row, now) === "active",
    );
  }, [ready, rows, collectionId, collection, views, active]);
  return {
    active,
    editing,
    setEditing,
    collectionId,
    collection,
    decisionsOnly,
    ready,
    saving,
    error,
    rows: focused,
    restricted: !ready || active === "urgent" || collectionId !== undefined,
    notifications: live ? notifications : undefined,
    retry: () => {
      setError(undefined);
      setRetry((n) => n + 1);
    },
    select: (active: Profiles["active"]) => void save({ ...state, active }),
    edit: (patch: Partial<Profiles["personal"]>) =>
      void save({ ...state, [active]: { ...state[active], ...patch } }),
  };
}
