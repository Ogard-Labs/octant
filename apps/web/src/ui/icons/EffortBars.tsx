const BARS = [4, 7, 10, 13] as const;

/** How many of the four bars a level fills, from its place among the levels a model has. */
export function effortBarsFilled(level: string, levels: ReadonlyArray<string>): number {
  const place = levels.indexOf(level);
  return place < 0 ? 0 : Math.max(1, Math.round(((place + 1) / levels.length) * BARS.length));
}

/**
 * The reasoning level as four rising bars, so it reads without its word. None
 * is filled while the provider decides.
 */
export function EffortBars(props: { readonly filled: number }) {
  return (
    <svg aria-hidden="true" fill="currentColor" height={16} viewBox="0 0 16 16" width={16}>
      {BARS.map((height, index) => (
        <rect
          height={height}
          key={height}
          opacity={index < props.filled ? undefined : 0.35}
          rx={0.75}
          width={2}
          x={1 + index * 4}
          y={14 - height}
        />
      ))}
    </svg>
  );
}
