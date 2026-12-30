import type { ActorChangeNotice } from "@octant/contracts/access-activity";
import { useNumberedNames, useSettingsDisplay } from "../privacy/displayMask";
import { describeNotice } from "./changeNoticeState";

/** Keep the original notice for actions and re-project even an already open confirmation. */
export function useChangeNoticeDisplay(
  notices: ReadonlyArray<ActorChangeNotice>,
  selected?: ActorChangeNotice,
) {
  const { enabled } = useSettingsDisplay();
  const actors = notices.map(({ actor }) => actor);
  if (selected) actors.push(selected.actor);
  const device = useNumberedNames(
    actors.flatMap((actor) => (actor.kind === "device" ? [actor.deviceId] : [])),
    (number) => `Device ${number}`,
  );
  const agent = useNumberedNames(
    actors.flatMap((actor) => (actor.kind === "agent" ? [actor.grantId] : [])),
    (number) => `Agent ${number}`,
  );
  const thread = useNumberedNames(
    notices.flatMap((notice) => (notice.kind === "thread-level-raised" ? [notice.threadId] : [])),
    (number) => `Thread ${number}`,
  );
  const provider = useNumberedNames(
    notices.flatMap((notice) =>
      notice.kind === "thread-level-raised" ? [] : [notice.providerInstanceId],
    ),
    (number) => `Provider ${number}`,
  );

  function project(source: ActorChangeNotice) {
    if (!enabled) return { ...source, source, description: describeNotice(source) };

    const original = source.actor;
    const actor =
      original.kind === "agent"
        ? { ...original, name: agent(original.grantId, original.name) }
        : { ...original, label: device(original.deviceId, original.label) };
    const shown =
      source.kind === "thread-level-raised"
        ? { ...source, actor, threadTitle: thread(source.threadId, source.threadTitle ?? "") }
        : {
            ...source,
            actor,
            providerName: provider(source.providerInstanceId, source.providerName ?? ""),
          };
    const who = actor.kind === "agent" ? actor.name : actor.label;
    return { ...shown, source, description: describeNotice(shown, who) };
  }
  return { enabled, project };
}
