/**
 * What a Project's standing-permission switches say, in one place so a window
 * and a browser the host's own person paired tell the person the same thing.
 * Each says what turning its switch on does, and which levels the switch does
 * not decide, so it is as true beside a switch that is off.
 */

/** The whole rule in a memory Project, whose threads have neither Plan nor Full access. */
export const TEXT_AGENT_MEMORY_WRITES_COPY =
  "Let agents save to this Project's memory without asking you. Each entry says an agent wrote it.";

export const AGENT_MEMORY_WRITES_COPY = `${TEXT_AGENT_MEMORY_WRITES_COPY} With Full access they never ask, and with Plan access they never save.`;

export const AGENT_ISSUE_UPDATES_COPY =
  "Let agents create, move, close and comment on GitHub and Linear issues without asking you, linked to their thread or not. With Strict on they still ask before they create an issue, before they change one that is not linked to their thread, and before any change once the thread has read outside content. With Full access they never ask, and with Plan access they change nothing.";

export const OWN_TOOLCHAIN_COPY =
  "Use the TypeScript this Project installs for type errors and go to definition, instead of the one bundled with Octant. That runs code from the repository, so Octant asks you to allow it first, for one checkout or the whole Project. With Full access it does not ask, and with Plan access it never runs. It can write the checkout and reach the hosts this Project's network rules allow. Only this computer, or a browser you paired yourself, can change this.";

export const AGENT_MERGE_COPY =
  "Let agents merge the pull requests their threads own without asking you each time.";

export const AGENT_PULL_REQUEST_COMMENTS_COPY =
  "Let agents comment on the pull requests their threads own without asking you for each post. A thread with Strict on still asks once it has read outside content. With Full access they never ask, and with Plan access they never post.";
