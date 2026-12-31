import type { ResolvedAppBackground } from "@octant/domain";
import { AppBackdrop, type BackgroundImageFetcher } from "../theme/AppBackdrop";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";

type Place = ResolvedAppBackground["scope"];

/** The lines of text a small window shows, as shares of their column. */
const SIDEBAR_LINES = [70, 52, 80, 60, 74, 46];
const THREAD_LINES = [92, 78, 86, 40];
/** A start screen asks one question. */
const QUESTION = [56];

/**
 * Where a ground shows, as two small windows: behind the whole of one, with the
 * sidebar and the thread on their sheets over it, and in the other a landscape
 * at the thread's foot, or any other ground on a start screen.
 */
export function GroundPlaces(props: {
  readonly ground: ResolvedAppBackground;
  readonly fetcher: BackgroundImageFetcher;
  readonly onChoose: (place: Place) => void;
}) {
  const { ground } = props;
  const calm = ground.landscape === undefined ? "start" : "foot";
  const places = [
    { id: "everywhere", label: "Everything", sample: "window" },
    { id: "welcome", label: calm === "start" ? "Start screens" : "Message box", sample: calm },
  ] as const satisfies ReadonlyArray<{ id: Place; label: string; sample: string }>;
  return (
    <OctantRadioGroup
      aria-label="Where the background shows"
      className="settings-ground-tiles settings-ground-tiles--places"
      onValueChange={(next) => {
        const place = places.find(({ id }) => id === next);
        if (place !== undefined) props.onChoose(place.id);
      }}
      value={ground.scope}
    >
      {places.map(({ id, label, sample }) => (
        <OctantRadioGroupItem
          aria-label={label}
          className="settings-ground-tile"
          key={id}
          value={id}
          variant="bare"
        >
          <span
            aria-hidden="true"
            className="settings-ground-tile__page settings-ground-place"
            data-octant-ground-sample
            data-sample-of={sample}
          >
            <span className="settings-ground-place__ground">
              <AppBackdrop fetcher={props.fetcher} placement="sample" resolved={ground} />
            </span>
            <Lines className="settings-ground-place__sidebar" widths={SIDEBAR_LINES} />
            <Lines
              className="settings-ground-place__thread"
              widths={sample === "start" ? QUESTION : THREAD_LINES}
            />
            <span className="settings-ground-place__box" />
          </span>
          <span aria-hidden="true" className="settings-ground-tile__label">
            {label}
          </span>
        </OctantRadioGroupItem>
      ))}
    </OctantRadioGroup>
  );
}

function Lines(props: { readonly className: string; readonly widths: ReadonlyArray<number> }) {
  return (
    <span className={props.className}>
      {props.widths.map((width, line) => (
        <span key={line} style={{ width: `${String(width)}%` }} />
      ))}
    </span>
  );
}
