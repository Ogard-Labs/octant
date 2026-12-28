import { useEffect } from "react";
import { useMobileThreads } from "../inbox/MobileThreadsContext";
import { t } from "../language/translate";
import { useMobileSession } from "../session/MobileSessionContext";
import { messageTime } from "../ui/turnTime";
import type { MobileHostRegistration } from "./HostRegistry";

// Never write this to disk or reuse a timestamp across pairings with the same name.
const lastRead = new WeakMap<MobileHostRegistration, number>();

/** A complete reply is evidence of contact. Thread activity may predate it by days. */
export function useLastContact(hostId: string): string {
  const { currentLists } = useMobileThreads();
  const { hosts, transports, health } = useMobileSession();
  const host = hosts.find((item) => item.hostId === hostId);
  const transport = transports.find((item) => item.hostId === hostId);
  const refused = health.some((item) => item.hostId === hostId && item.kind === "unauthorized");
  const at = transport && currentLists.get(transport);
  useEffect(() => {
    for (const registration of hosts) {
      if (
        health.some((item) => item.hostId === registration.hostId && item.kind === "unauthorized")
      ) {
        lastRead.delete(registration);
        continue;
      }
      const current = transports.find((item) => item.hostId === registration.hostId);
      const read = current && currentLists.get(current);
      if (read !== undefined) lastRead.set(registration, read);
    }
  }, [currentLists, health, hosts, transports]);
  const known = host && !refused ? (at ?? lastRead.get(host)) : undefined;
  return known === undefined
    ? t("Last contact unknown")
    : t`Last contact ${messageTime(new Date(known).toISOString(), new Date())}`;
}
