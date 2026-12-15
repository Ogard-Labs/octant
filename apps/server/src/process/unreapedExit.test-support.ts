/**
 * Ends `pids` just before a timeout fires and holds the event loop past it,
 * so the timeout runs while the ended process is not reaped yet: on macOS its
 * process group then answers EPERM, not ESRCH, until it is reaped.
 *
 * The timeout must be armed no earlier than `started` and before the process
 * could report its pid at `ready`. The kill comes 300 ms before the earliest
 * deadline, so the loop is held only briefly; acting a fixed second after
 * `started` instead ran into the timeout itself when the process was slow to
 * report its pid. The hold starts in the check phase, so the loop's next turn
 * runs the due timeout before it reads the ended process's exit.
 */
export async function endJustBeforeTimeout(input: {
  readonly pids: ReadonlyArray<number>;
  readonly started: number;
  readonly ready: number;
  readonly timeoutMs: number;
}): Promise<void> {
  const killAt = input.started + input.timeoutMs - 300;
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, killAt - Date.now())));
  await new Promise<void>((resolve, reject) =>
    setImmediate(() => {
      try {
        for (const pid of input.pids) process.kill(pid, "SIGKILL");
      } catch (error) {
        reject(error);
        return;
      }
      while (Date.now() < input.ready + input.timeoutMs + 100) {
        // Hold the event loop, which is what reaps the ended process.
      }
      resolve();
    }),
  );
}
