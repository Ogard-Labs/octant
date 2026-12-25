/**
 * The first request of a thread that writes a workflow. Nothing is sent: the
 * words land in a New thread draft for the person to read over, and the agent
 * they go to loads the bundled skill by its name.
 */
export function workflowDraftPrompt(task?: string): string {
  const ask = "Use the writing-workflows skill to write a workflow for this Project.";
  return task === undefined
    ? `${ask} It should `
    : `${ask} ${task} Ask me about anything this Project leaves open before you write it.`;
}

export interface WorkflowStarter {
  readonly label: string;
  /** What the workflow would do, in one sentence. */
  readonly description: string;
  readonly task: string;
}

/** Each is a fixed sequence with a question to the person in it, which is what a workflow is for. */
export const WORKFLOW_STARTERS: ReadonlyArray<WorkflowStarter> = [
  {
    label: "Triage new issues",
    description: "Reads each new issue, suggests a label and a priority, and asks you to approve.",
    task: "It should read each new issue, suggest a label and a priority with a reason, and ask me before it changes the issue.",
  },
  {
    label: "Review a pull request in stages",
    description: "Checks the tests, then the changed code, and asks you before it comments.",
    task: "It should take a pull request, run the tests, review the changed code, and show me the comments before it posts them.",
  },
  {
    label: "Update dependencies",
    description:
      "Updates one dependency at a time, runs the tests, and asks before a pull request.",
    task: "It should update one outdated dependency at a time, run the tests after each, and ask me before it opens a pull request.",
  },
];
