import { CANVAS_EXPORT_LINK_MAX_EXPIRY_DAYS } from "@octant/contracts/canvas-export";

const OFFERED_DAYS: ReadonlyArray<number> = [1, 7, 30, 90, 365];

export interface CanvasExportLinkExpiryChoices {
  /** In order, with the destination's own default among them. */
  readonly days: ReadonlyArray<number>;
  /** Whether the link may also be one that never ends. */
  readonly never: boolean;
}

/**
 * How long a person may choose that a link lasts. Where the account it goes to
 * has a limit, that is the longest there is.
 */
export function canvasExportLinkExpiryChoices(input: {
  readonly defaultDays: number;
  readonly mostDays?: number | undefined;
}): CanvasExportLinkExpiryChoices {
  const { defaultDays, mostDays } = input;
  const most = Math.min(mostDays ?? Infinity, CANVAS_EXPORT_LINK_MAX_EXPIRY_DAYS);
  const days = new Set([...OFFERED_DAYS, defaultDays, most]);
  return {
    days: [...days].filter((each) => each <= most).sort((one, other) => one - other),
    never: mostDays === undefined,
  };
}
