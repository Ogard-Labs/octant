import { randomUUID } from "node:crypto";
import { ProjectId, WorkThreadId, type EventActor } from "@octant/contracts";
import { Schema } from "effect";
import type { EventRegistry } from "../persistence/eventRegistry";
import type { Journal } from "../persistence/journal";
import type { PersistenceService } from "../persistence/persistenceService";
import type { ShellService } from "../shellService";
import { JournalBotAssignmentStore } from "./botAssignmentStore";

const lead = {
  aggregateType: "bot-lead",
  aggregateId: "00000000-0000-4000-8000-000000000931",
};
const reserved = "bot.lead-reserved@1";
const LeadReservation = Schema.Struct({
  octoId: Schema.String.check(Schema.isGUID()).pipe(Schema.brand("OctoId")),
  generation: Schema.Literal(1),
  homeProjectId: ProjectId,
  conversationId: WorkThreadId,
});
const decodeReservation = Schema.decodeUnknownSync(LeadReservation, { onExcessProperty: "error" });

export function registerBotIdentityEvents(events: EventRegistry): void {
  events.register(reserved, 1, LeadReservation);
}

function readReservation(journal: Journal) {
  const event = journal.latestAggregateEvent(lead);
  if (!event) return undefined;
  if (event.eventName !== reserved || event.eventVersion !== 1 || event.aggregateVersion !== 1) {
    throw new Error("Unexpected Navigator reservation.");
  }
  return { hostId: event.hostId, ...decodeReservation(event.payload) };
}

// The shell owns the transaction and checks the settings revision before
// calling us. A failed opt-in cannot leave a partial identity. There is no
// cache to invalidate on rollback or on a switch change from another window.
function reserveLead(journal: Journal, actor: EventActor): void {
  if (readReservation(journal)) return;
  journal.append({
    aggregate: lead,
    expectedVersion: 0,
    events: [
      {
        eventName: reserved,
        eventVersion: 1,
        eventId: randomUUID(),
        actor,
        correlationId: randomUUID(),
        occurredAt: new Date().toISOString(),
        payload: decodeReservation({
          octoId: randomUUID(),
          generation: 1,
          homeProjectId: randomUUID(),
          conversationId: randomUUID(),
        }),
      },
    ],
  });
}

export function wireBotFoundation(
  persistence: Pick<PersistenceService, "journal" | "readShellSettings">,
  shell: Pick<ShellService, "onSettingsReplaced">,
) {
  const { journal } = persistence;
  const enabled = () => persistence.readShellSettings()?.settings.botsEnabled === true;
  shell.onSettingsReplaced(({ previous, settings, actor }) => {
    if (settings.botsEnabled && !previous.botsEnabled) reserveLead(journal, actor);
    return undefined;
  });

  // Reserved ids do not establish a Project binding or confer authority.
  // Keep the existing Navigator conversation in place until a private home
  // can be bound. This store records metadata only and has no dispatcher.
  return {
    readLead: () => (enabled() ? readReservation(journal) : undefined),
    assignments: new JournalBotAssignmentStore({
      journal,
      enabled,
      identity: () => readReservation(journal),
    }),
  };
}
