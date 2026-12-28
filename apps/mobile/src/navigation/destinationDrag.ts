/**
 * Swap when the dragged row covers half a neighbour. Rows can have different
 * heights at larger system text sizes. Clamp the preview inside the section.
 */
export function destinationDrag(heights: ReadonlyArray<number>, from: number, travel: number) {
  const step = travel < 0 ? -1 : 1;
  const distance = Math.abs(travel);
  let to = from;
  let crossed = 0;
  for (let index = from + step; index >= 0 && index < heights.length; index += step) {
    const height = heights[index];
    if (height === undefined) break;
    if (distance < crossed + height / 2) return { to, offset: travel };
    crossed += height;
    to = index;
  }
  return { to, offset: Math.min(crossed, distance) * step };
}
