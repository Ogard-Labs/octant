/**
 * Octant's own limits that protect no hard line, each a setting whose default
 * is the value it had as a fixed limit (docs/design/approvals.md, Octant's own limits become settings). Each top stays finite: the
 * journal, spend ceilings and the person's Stop bound what an agent does, and
 * a finite top keeps a mistyped number from meaning "without end".
 *
 * They live here, importing nothing, because Shell settings and each owner
 * (pull requests, coordinators, wake-ups) read them, and the owners' modules
 * import modules that import Shell settings.
 */

/** How many wake-ups one thread may have waiting, missed ones included. */
export const DEFAULT_THREAD_WAKEUPS_WAITING = 8;
export const MAX_THREAD_WAKEUPS_WAITING_SETTING = 64;

/** How many coordinators a checkout Project may hold, the planner included. */
export const MAX_COORDINATORS_PER_PROJECT = 4;
/** The most a person may set; each coordinator is a person's thread and keeps a finite top. */
export const MAX_COORDINATORS_PER_PROJECT_SETTING = 32;

/**
 * A coordinator's hourly and round bounds when the person set none
 * (docs/design/coordinator-threads.md, Bounds and Talking to workers), and
 * every other thread's message-wake bounds unless Settings says otherwise.
 */
export const DEFAULT_COORDINATOR_WAKES_PER_HOUR = 30;
export const DEFAULT_COORDINATOR_ROUNDS = 10;
/**
 * The most a person may set. These bounds are what stops two agents waking
 * each other without end, so each keeps a finite top.
 */
export const MAX_COORDINATOR_WAKES_PER_HOUR = 600;
export const MAX_COORDINATOR_ROUNDS = 100;

/**
 * Automatic attempts Auto-fix makes on one distinct failure before it stops
 * and hands the pull request back to the person. The setting's top bounds
 * what a journaled wake may record.
 */
export const CODE_PROJECT_PULL_REQUEST_AUTO_FIX_MAX_ATTEMPTS = 3;
export const MAX_CODE_PROJECT_PULL_REQUEST_AUTO_FIX_ATTEMPTS_SETTING = 20;
/**
 * Started wakes one watch makes before it stops, so a pull request that keeps
 * changing hands the thread back to the person instead of waking it forever.
 */
export const CODE_PROJECT_PULL_REQUEST_WATCH_MAX_WAKES = 10;
export const MAX_CODE_PROJECT_PULL_REQUEST_WATCH_WAKES_SETTING = 100;
/**
 * How long a watch lasts after it is turned on. Three days covers a review
 * round across a weekend; a watch nobody renews then ends on its own.
 */
export const CODE_PROJECT_PULL_REQUEST_WATCH_LIFETIME_DAYS = 3;
export const MAX_CODE_PROJECT_PULL_REQUEST_WATCH_DAYS_SETTING = 30;

/** Thread messages one turn may send to other threads under Strict. */
export const DEFAULT_THREAD_MESSAGES_PER_TURN = 3;
export const MAX_THREAD_MESSAGES_PER_TURN_SETTING = 20;

/** Sibling-thread `read` calls one turn may make under Strict. */
export const DEFAULT_SIBLING_THREAD_READS_PER_TURN = 8;
export const MAX_SIBLING_THREAD_READS_PER_TURN_SETTING = 64;

/** Sibling-thread `wait` calls one turn may make under Strict. */
export const DEFAULT_SIBLING_THREAD_WAITS_PER_TURN = 4;
export const MAX_SIBLING_THREAD_WAITS_PER_TURN_SETTING = 32;

/** One `octant_threads` `wait` on another thread, in seconds. */
export const DEFAULT_SIBLING_THREAD_WAIT_LIMIT_SECONDS = 120;
export const MAX_SIBLING_THREAD_WAIT_LIMIT_SECONDS_SETTING = 3_600;

/** A child run's `wait`, in seconds. */
export const DEFAULT_CHILD_RUN_WAIT_LIMIT_SECONDS = 120;
export const MAX_CHILD_RUN_WAIT_LIMIT_SECONDS_SETTING = 3_600;

/**
 * Octant Shield's brakes: after this many denials in a row the next call goes
 * to the person, and after this many in one thread every call does. The tops
 * stay finite so the brake always exists; the person may only move it.
 */
export const DEFAULT_SHIELD_DENIALS_IN_A_ROW = 3;
export const MAX_SHIELD_DENIALS_IN_A_ROW_SETTING = 50;
export const DEFAULT_SHIELD_DENIALS_PER_THREAD = 20;
export const MAX_SHIELD_DENIALS_PER_THREAD_SETTING = 500;

/**
 * How late, in hours, a follow-up may still run after its time, whether the
 * host was asleep or its thread was busy. Past it the follow-up is recorded
 * missed rather than sending a check-in that may no longer make sense.
 */
export const DEFAULT_FOLLOW_UP_LATENESS_LIMIT_HOURS = 24;
export const MAX_FOLLOW_UP_LATENESS_LIMIT_HOURS_SETTING = 720;

/**
 * How long, in minutes, a provider command shown in Settings › Skills &
 * Extensions may still be run with "Run this command once". A secret held for
 * a shown command is deleted when this runs out, so the top stays finite.
 */
export const DEFAULT_TOOLING_COMMAND_CONFIRM_MINUTES = 10;
export const MAX_TOOLING_COMMAND_CONFIRM_MINUTES_SETTING = 1_440;

/**
 * Scripted workflows (docs/design/workflows.md, Settings). The step limit's
 * top is the largest step count the replay benchmark passes on both hosts it
 * measures; a run's replay cost grows with its step count, so the top stays
 * finite. The other tops keep a mistyped number from meaning "without end".
 */
export const DEFAULT_WORKFLOW_RUNS_ACTIVE = 8;
export const MAX_WORKFLOW_RUNS_ACTIVE_SETTING = 64;
export const DEFAULT_WORKFLOW_STEPS_PER_RUN = 200;
export const MIN_WORKFLOW_STEPS_PER_RUN_SETTING = 10;
export const MAX_WORKFLOW_STEPS_PER_RUN_SETTING = 1_000;
export const DEFAULT_WORKFLOW_AGENT_TURNS_PER_RUN = 25;
export const MAX_WORKFLOW_AGENT_TURNS_PER_RUN_SETTING = 1_000;
export const DEFAULT_WORKFLOW_SCRIPT_SECONDS = 30;
export const MAX_WORKFLOW_SCRIPT_SECONDS_SETTING = 600;

/**
 * Octant Harness's own limits (docs/design/native-harness.md, Settings). How
 * long a model may send nothing before its request is given up, in seconds: a
 * local model that loads slowly needs longer, and the top stays finite so a
 * dead connection always ends.
 */
export const DEFAULT_HARNESS_MODEL_SILENCE_SECONDS = 120;
export const MIN_HARNESS_MODEL_SILENCE_SECONDS_SETTING = 30;
export const MAX_HARNESS_MODEL_SILENCE_SECONDS_SETTING = 1_800;
/** How many times one request is sent while its endpoint is busy or unreachable, the first included. */
export const DEFAULT_HARNESS_REQUEST_TRIES = 5;
export const MAX_HARNESS_REQUEST_TRIES_SETTING = 10;
/**
 * How long a command runs when the model names no time of its own, in seconds.
 * The top is the longest time the model may ask for itself.
 */
export const DEFAULT_HARNESS_COMMAND_SECONDS = 120;
export const MIN_HARNESS_COMMAND_SECONDS_SETTING = 10;
export const MAX_HARNESS_COMMAND_SECONDS_SETTING = 600;
/**
 * How much of a command's output the model reads, in kilobytes, counted from
 * its end. A tool result holds 64 KB as it is encoded, so the top leaves room
 * for that, and output that grows more than it leaves is cut shorter.
 */
export const DEFAULT_HARNESS_COMMAND_OUTPUT_KILOBYTES = 32;
export const MIN_HARNESS_COMMAND_OUTPUT_KILOBYTES_SETTING = 4;
export const MAX_HARNESS_COMMAND_OUTPUT_KILOBYTES_SETTING = 48;
