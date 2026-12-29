/**
 * What a coordinator's roster says where Octant starts a turn on it when a
 * worker changes. A turn that sits in `wait` cannot answer the person, so the
 * wake does the waiting (docs/design/coordinator-threads.md#talking-to-workers).
 */
export const END_TURN_GUIDANCE =
  "When only waiting for workers is left, end your turn instead of calling wait: Octant starts your next turn when one finishes or needs something, and the person can talk to you meanwhile.";
