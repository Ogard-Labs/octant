import { Schema } from "effect";

export const GITHUB_SECRET =
  /(?:gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,}|bearer\s+|token=|authorization)/i;
export const GITLAB_SECRET =
  /(?:\b(?:glpat|gloas|gldt|glrtr?|glcbt|gljsrt|glptt|glft|glimt|glagent|glwt|glsoat|glffct)-[A-Za-z0-9_-]{8,}|GR1348941[A-Za-z0-9_-]{8,}|bearer\s+|token=|private-token)/i;

/** A GitLab username. */
export const GitlabLogin = Schema.String.check(
  Schema.isMaxLength(255),
  Schema.isPattern(/^[A-Za-z0-9_.][A-Za-z0-9_.-]*$/),
);
