/** One helper's question as `wait` reported it to one parent turn. */
export interface ChildQuestionReport {
  readonly parentThreadId: string;
  readonly parentTurnId: string;
  readonly runId: string;
  readonly requestId: string;
}

/**
 * The host-wide record of which parent turn `octant_agents` `wait` told about
 * which helper's pending question. It lives in memory only: a restart settles
 * every waiting question, so nothing it held outlives one. A report is
 * dropped when its question settles, however it settled.
 */
export class ChildQuestionReports {
  readonly #reports = new Map<string, ChildQuestionReport>();

  record(report: ChildQuestionReport): void {
    this.#reports.set(keyOf(report), report);
  }

  has(report: ChildQuestionReport): boolean {
    return this.#reports.has(keyOf(report));
  }

  /** Drops every report of this question under its parent thread. */
  settle(input: { readonly threadId: string; readonly questionId: string }): void {
    for (const [key, report] of this.#reports) {
      if (report.parentThreadId === input.threadId && report.requestId === input.questionId) {
        this.#reports.delete(key);
      }
    }
  }
}

function keyOf(report: ChildQuestionReport): string {
  return JSON.stringify([
    report.parentThreadId,
    report.parentTurnId,
    report.runId,
    report.requestId,
  ]);
}
