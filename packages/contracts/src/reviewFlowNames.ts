import { Schema } from "effect";
import { ProjectId } from "./projects";

/**
 * The parts of review flows a thread's own record and Code settings hold: a
 * flow's name and a Project's choice. The whole record, its stages and its
 * bounds are in `reviewFlows.ts`, which loads with the views that edit them.
 * A module is bundled whole, so these stay apart to keep that one off the
 * window's first load.
 */

/**
 * A name's fixed size. It protects stored data, not a hard line: a name is
 * shown in a stage box and a row label, and a flow's name is journaled on
 * every worker started with it.
 */
export const MAX_REVIEW_FLOW_NAME_LENGTH = 40;

/** A name, a "when" line and a note are each one line. */
export const REVIEW_FLOW_ONE_LINE = Schema.isPattern(/^[^\n\r]*$/);

/**
 * A name as the record stores it. A worker's thread record and a proposal
 * carry a flow's name in this shape, copied from the record by the host.
 */
export const ReviewFlowName = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(MAX_REVIEW_FLOW_NAME_LENGTH),
  REVIEW_FLOW_ONE_LINE,
);
export type ReviewFlowName = typeof ReviewFlowName.Type;

/**
 * A checkout Project's own Review flows choice. Off is the only stored value: a
 * Project not listed uses Settings. Off sends no block to any thread of the
 * Project and refuses `flow` on a `start` there.
 */
export const ProjectReviewFlowsChoice = Schema.Literal("off");
export type ProjectReviewFlowsChoice = typeof ProjectReviewFlowsChoice.Type;

/** At most this many Projects may carry their own Review flows choice. */
export const MAX_REVIEW_FLOWS_PROJECT_CHOICES = 256;

/** Per-Project choices, keyed by Project id. */
export const ReviewFlowsByProject = Schema.Record(ProjectId, ProjectReviewFlowsChoice).check(
  Schema.makeFilter((entries) => Object.keys(entries).length <= MAX_REVIEW_FLOWS_PROJECT_CHOICES, {
    message: "Too many Project choices.",
  }),
);
export type ReviewFlowsByProject = typeof ReviewFlowsByProject.Type;
