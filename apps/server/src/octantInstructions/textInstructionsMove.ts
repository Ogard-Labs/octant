import {
  decodeUtcTimestamp,
  type AggregateVersion,
  type EventActor,
  type FolderlessSettings,
} from "@octant/contracts";
import { decodeFolderlessSettingsUpdated } from "@octant/contracts/folderless-threads";
import { UNSENT_TEXT_INSTRUCTIONS } from "@octant/domain/folderless-thread-policy";
import { octantInstructionsWithinLimit } from "@octant/domain/octant-instructions-policy";
import { FOLDERLESS_SETTINGS_AGGREGATE_ID } from "../persistence/folderlessThreadProjection";
import type { Journal } from "../persistence/journal";
import { replayAggregateTypesInOrder } from "../persistence/journalHydration";
import type { PersistenceService } from "../persistence/persistenceService";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import type { OctantInstructionsStore } from "./octantInstructionsStore";

const SETTINGS_AGGREGATE_TYPE = "text-settings";

/** What became of the text saved for text threads alone. */
export type TextInstructionsMove = "nothing-to-move" | "moved" | "kept";

/**
 * Moves the instructions a person once saved for text threads alone to the end
 * of their own instructions for Octant, which every thread receives. Nothing
 * sends the old text any more, so left alone their words would silently stop
 * counting. It runs at every start, because an older app can still save one.
 *
 * Any paired device could save the old text, and only the person may write the
 * new one, so a text that may be someone else's is kept where it is, unsent. So
 * is one that does not fit, rather than cut. Settings shows a kept text beside
 * Your instructions, where the person adds or removes it.
 *
 * The person's own instructions are written first. A start cut off before the
 * old text is cleared finds it already there and only clears it.
 */
export function moveTextInstructions(options: {
  readonly persistence: Pick<PersistenceService, "journal" | "readFolderlessSettings">;
  readonly instructions: Pick<OctantInstructionsStore, "change" | "view">;
  /** Whether a paired device acts as the host's own person. */
  readonly isPersonDevice: (deviceId: string) => boolean;
  /**
   * Whether a device the person never approved ever had access here. Older
   * builds journaled every device's save of these settings as the local
   * person's, so on such a host that name proves nothing.
   */
  readonly hadUnapprovedDevice: () => boolean;
  readonly uuid: () => string;
  readonly clock: () => string;
}): TextInstructionsMove {
  const stored = options.persistence.readFolderlessSettings();
  if (stored === undefined) return "nothing-to-move";
  const text = stored.settings.defaultPersonalityInstructions;
  if (text === UNSENT_TEXT_INSTRUCTIONS) return "nothing-to-move";

  const current = options.instructions.view(true);
  if (!current.instructions.includes(text)) {
    const author = authorOf(text, options.persistence.journal);
    const byThePerson =
      author?.kind === "remote-device"
        ? options.isPersonDevice(String(author.deviceId))
        : author?.kind === "local-user" && !options.hadUnapprovedDevice();
    if (author === undefined || !byThePerson) return "kept";
    const joined =
      current.instructions.trim().length === 0 ? text : `${current.instructions}\n\n${text}`;
    if (!octantInstructionsWithinLimit("person", joined)) return "kept";
    const changed = options.instructions.change(
      {
        kind: "change-person-instructions",
        expectedVersion: current.version,
        instructions: joined,
      },
      { actor: author, actsAsHostPerson: true },
    );
    if (changed.kind !== "octant-instructions") return "kept";
  }
  const updatedAt = decodeUtcTimestamp(options.clock());
  const settings: FolderlessSettings = {
    ...stored.settings,
    defaultPersonalityInstructions: UNSENT_TEXT_INSTRUCTIONS,
    version: (stored.aggregateVersion + 1) as AggregateVersion,
    updatedAt,
  };
  options.persistence.journal.append({
    aggregate: {
      aggregateType: SETTINGS_AGGREGATE_TYPE,
      aggregateId: FOLDERLESS_SETTINGS_AGGREGATE_ID,
    },
    expectedVersion: stored.aggregateVersion,
    events: [
      {
        eventId: options.uuid(),
        eventName: "text.settings-updated@1",
        eventVersion: 1,
        correlationId: options.uuid(),
        actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
        occurredAt: updatedAt,
        payload: { kind: "settings-updated", settings },
      },
    ],
  });
  return "moved";
}

/**
 * Who wrote the text as it stands. Every save of these settings carries the
 * text along, so its author is whoever last changed it, not whoever saved last.
 */
function authorOf(
  text: string,
  journal: Pick<Journal, "replayAggregateType">,
): EventActor | undefined {
  let held: string | undefined;
  let author: EventActor | undefined;
  for (const event of replayAggregateTypesInOrder(journal, [SETTINGS_AGGREGATE_TYPE])) {
    const saved = decodeFolderlessSettingsUpdated(event.payload).settings
      .defaultPersonalityInstructions;
    if (saved === held) continue;
    held = saved;
    author = event.actor;
  }
  return held === text ? author : undefined;
}
