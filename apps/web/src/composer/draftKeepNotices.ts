import type { ComposerNoticeItem } from "./ComposerNotice";
import { COMPOSER_STAGED_DROPPED_NOTE } from "./composerThreadDraftStore";

/**
 * What a thread's kept draft lost or could not save, in every mode. Both stand
 * until the draft itself settles them, so neither has a cross.
 */
export function draftKeepNotices(draft: {
  readonly stagedDropped: boolean | undefined;
  readonly persistError: string | undefined;
}): ReadonlyArray<ComposerNoticeItem> {
  return [
    ...(draft.stagedDropped === true
      ? [
          {
            key: "staged-dropped",
            tone: "neutral" as const,
            text: COMPOSER_STAGED_DROPPED_NOTE,
          },
        ]
      : []),
    ...(draft.persistError === undefined
      ? []
      : [
          {
            key: "persist-error",
            tone: "warning" as const,
            title: "Draft not saved",
            text: draft.persistError,
          },
        ]),
  ];
}
