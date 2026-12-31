import { NEAR_LIMIT_PERCENT } from "../context/composerLimitWindows";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import { formatDateTime, type TimestampFormatPreference } from "../theme/timestampFormat";
import { DotMeter, DotMeterPace } from "../ui/DotMeter";
import { limitForecast, outlookPhrase, type LimitWindowReading } from "./limitPace";
import { shownPercent } from "./pooledProviderLimits";

/**
 * One limit: its name, what is left as a meter and a figure, and when it
 * resets. Under the meter stands what follows from that: whether the rest lasts
 * until the reset, and whatever else the provider said. A window of one account
 * and an account's part of a window several share are the same row.
 */
export function LimitWindowRow(props: {
  readonly name: string;
  /** What the meter measures, for someone who reaches it on its own. */
  readonly meterLabel: string;
  /** Absent where the account has reported nothing for this window. */
  readonly reading: LimitWindowReading | undefined;
  /** Whose reading it is, where several accounts share the window. */
  readonly account?: string;
  readonly notes?: ReadonlyArray<string>;
  readonly now: number;
}) {
  const { now, reading } = props;
  const expired =
    reading?.awaitingUpdate === true ||
    (reading?.resetsAt !== undefined && Date.parse(reading.resetsAt) <= now);
  // A reading from before its reset says nothing about what is left now.
  const known = reading === undefined || expired ? undefined : reading;
  const left =
    known?.remainingPercent === undefined ? undefined : shownPercent(known.remainingPercent);
  const forecast = known === undefined ? {} : limitForecast(known, now);
  const pace = forecast.elapsedPercent === undefined ? undefined : 100 - forecast.elapsedPercent;
  const spent = known !== undefined && (known.exhausted || left === 0);
  // The account is spent even where this window still has a share left: a
  // provider flags the account, not the window that ran out.
  const notes = [
    ...(known?.exhausted === true && left !== undefined && left > 0
      ? [`${left}% of this window left`]
      : []),
    ...(expired ? [] : (props.notes ?? [])),
    ...(reading?.stale === true && props.account !== undefined ? ["Stale"] : []),
  ];
  return (
    <div className="limit-row" data-reading={known === undefined ? "none" : "reading"}>
      <span className="limit-row__name" title={props.name}>
        {props.name}
      </span>
      <span className="limit-row__meter">
        {left === undefined && !spent ? (
          // No reading is a line of dots, as a day nobody reported is in a chart:
          // it must never look like a limit with nothing left.
          <span
            aria-hidden="true"
            className="limit-row__none"
            data-state={reading === undefined ? "missing" : expired ? "awaiting" : "unreported"}
          />
        ) : (
          <DotMeter
            // A limit reached with no share reported has no figure to measure.
            label={left === undefined ? undefined : props.meterLabel}
            level={spent ? "spent" : (left ?? 0) <= 100 - NEAR_LIMIT_PERCENT ? "near" : "ok"}
            share={(left ?? 0) / 100}
          />
        )}
        {spent || left === undefined || pace === undefined ? null : (
          <DotMeterPace
            label={`${props.account === undefined ? "" : `${props.account}: `}Even spending would leave ${pace}% by now: ${100 - pace}% of the window has passed`}
            share={pace / 100}
            title={`Even spending would leave ${pace}% by now`}
          />
        )}
      </span>
      <span className="limit-row__figure" data-stopped={known?.exhausted || undefined}>
        {reading === undefined
          ? "No reading"
          : expired
            ? "Awaiting updated limits"
            : reading.exhausted
              ? "Limit reached"
              : left === undefined
                ? "Remaining not reported"
                : `${left}% left`}
      </span>
      {known?.resetsAt === undefined ? null : <ResetTime now={now} resetsAt={known.resetsAt} />}
      {forecast.outlook === undefined && notes.length === 0 ? null : (
        <span className="limit-row__notes">
          {forecast.outlook === undefined ? null : (
            <span data-outlook={forecast.outlook.kind}>{outlookPhrase(forecast.outlook)}</span>
          )}
          {notes.map((note) => (
            <span key={note}>{note}</span>
          ))}
        </span>
      )}
    </div>
  );
}

function ResetTime(props: { readonly resetsAt: string; readonly now: number }) {
  const timestampFormat = useTimestampFormat();
  return (
    <time
      className="limit-row__reset"
      dateTime={props.resetsAt}
      title={formatLimitTime(props.resetsAt, timestampFormat)}
    >
      {resetCountdown(props.resetsAt, props.now)}
    </time>
  );
}

function resetCountdown(resetsAt: string, now: number): string {
  const minutes = Math.max(1, Math.ceil((Date.parse(resetsAt) - now) / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const remainder = minutes % 60;
  if (days > 0) return `Resets in ${days}d${hours > 0 ? ` ${hours}h` : ""}`;
  if (hours > 0) return `Resets in ${hours}h${remainder > 0 ? ` ${remainder}m` : ""}`;
  return `Resets in ${minutes}m`;
}

/**
 * The app's short date ("Dec 17, 10:37 PM", the year only when it is not this
 * year): a reading is minutes old, and the full style's year said nothing.
 */
export function formatLimitTime(
  value: string,
  timestampFormat?: TimestampFormatPreference,
): string {
  const thisYear = new Date(value).getFullYear() === new Date().getFullYear();
  return formatDateTime(
    value,
    {
      month: "short",
      day: "numeric",
      ...(thisYear ? {} : { year: "numeric" }),
      hour: "numeric",
      minute: "2-digit",
    },
    timestampFormat,
  );
}
