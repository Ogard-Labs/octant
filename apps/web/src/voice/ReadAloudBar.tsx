import { formatReadAloudSpeed, READ_ALOUD_SPEEDS } from "@octant/domain";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { ArrowUpRight, Pause, Play, Stop, Volume2 } from "../ui/icons";
import { useActiveReadAloud } from "./useReadAloud";
import "./read-aloud-bar.css";

const SPEED_OPTIONS = READ_ALOUD_SPEEDS.map((speed) => ({
  id: String(speed),
  label: formatReadAloudSpeed(speed),
}));

/**
 * Foreground playback bar mounted once per window. Visible only while a reply
 * or voice sample is loading, speaking, or paused, showing where speech came
 * from and offering return, pause/resume, speed, full vs short mode, and stop.
 */
export function ReadAloudBar() {
  const { snapshot, controller } = useActiveReadAloud();
  if (controller === undefined || snapshot === undefined || snapshot.phase === "idle") {
    return null;
  }

  const origin = snapshot.originLabel ?? "Reply";
  const expressive = snapshot.engine === "expressive";
  const statusText =
    snapshot.phase === "loading"
      ? expressive
        ? "Loading expressive voice…"
        : "Loading voice…"
      : snapshot.phase === "paused"
        ? expressive
          ? "Paused · Expressive playback (may paraphrase)"
          : "Paused"
        : snapshot.segmentCount > 1
          ? expressive
            ? `Expressive playback ${String(snapshot.segmentIndex + 1)} of ${String(snapshot.segmentCount)} (may paraphrase)`
            : `Reading ${String(snapshot.segmentIndex + 1)} of ${String(snapshot.segmentCount)}`
          : expressive
            ? "Expressive playback (may paraphrase)"
            : "Reading aloud";

  return (
    <section
      aria-label="Read aloud playback"
      className="read-aloud-bar"
      data-mode={snapshot.mode}
      data-phase={snapshot.phase}
    >
      <div className="read-aloud-bar__origin">
        <Volume2 aria-hidden="true" className="read-aloud-bar__origin-icon" size={16} />
        <div className="read-aloud-bar__meta">
          <div className="read-aloud-bar__title-row">
            {snapshot.canReturn ? (
              <OctantButton
                className="read-aloud-bar__return"
                onClick={() => controller.returnToOrigin()}
                size="sm"
                type="button"
                variant="ghost"
              >
                <span className="read-aloud-bar__source-label">{origin}</span>
                <ArrowUpRight aria-hidden="true" size={12} />
              </OctantButton>
            ) : (
              <span className="read-aloud-bar__source">{origin}</span>
            )}
            <span aria-live="polite" className="read-aloud-bar__status" role="status">
              {statusText}
            </span>
          </div>
          {snapshot.notice === undefined ? null : (
            <span className="read-aloud-bar__notice" role="status">
              {snapshot.notice}
            </span>
          )}
        </div>
      </div>

      <div className="read-aloud-bar__controls">
        {snapshot.phase === "paused" ? (
          <OctantIconButton
            label="Resume reading"
            onClick={() => controller.resume()}
            size="icon-sm"
            variant="ghost"
          >
            <Play aria-hidden="true" size={16} />
          </OctantIconButton>
        ) : (
          <OctantIconButton
            label="Pause reading"
            onClick={() => controller.pause()}
            size="icon-sm"
            variant="ghost"
          >
            <Pause aria-hidden="true" size={16} />
          </OctantIconButton>
        )}

        <OctantSelectField
          aria-label="Reading speed"
          className="read-aloud-bar__speed window-no-drag"
          onValueChange={(value) => {
            const parsed = Number(value);
            if (Number.isFinite(parsed)) controller.setSpeed(parsed);
          }}
          options={SPEED_OPTIONS}
          value={String(snapshot.speed)}
        />

        {snapshot.canSwitchMode ? (
          <OctantButton
            aria-pressed={snapshot.mode === "brief"}
            onClick={() => controller.setMode(snapshot.mode === "brief" ? "full" : "brief")}
            size="sm"
            type="button"
            variant="ghost"
          >
            {snapshot.mode === "brief" ? "Read full reply" : "Short version"}
          </OctantButton>
        ) : null}

        <OctantIconButton
          label="Stop reading"
          onClick={() => controller.stop()}
          size="icon-sm"
          variant="ghost"
        >
          <Stop aria-hidden="true" size={16} weight="fill" />
        </OctantIconButton>
      </div>
    </section>
  );
}
