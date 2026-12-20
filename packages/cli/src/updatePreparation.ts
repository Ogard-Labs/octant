import type { HostUpdateStatus } from "@octant/contracts/host-update";

// Match fleet preparation. Download and verification can take minutes on a
// slow host, independently of the person's --wait choice for draining work.
const POLL_MS = 1_000;
const PREPARATION_TIMEOUT_MS = 15 * 60_000;

export async function waitForUpdatePreparation(
  initial: HostUpdateStatus,
  readStatus: () => Promise<HostUpdateStatus | undefined>,
  sleep: (ms: number) => Promise<void>,
): Promise<HostUpdateStatus> {
  let status = initial;
  const deadline = performance.now() + PREPARATION_TIMEOUT_MS;
  for (let waited = 0; status.state === "preparing"; waited += POLL_MS) {
    if (waited >= PREPARATION_TIMEOUT_MS || performance.now() >= deadline) {
      return {
        ...status,
        message:
          "Timed out waiting for the host to prepare the update. No installation was requested. Check the host status before retrying.",
      };
    }
    await sleep(POLL_MS);
    const next = await readStatus();
    if (next === undefined) {
      return {
        ...status,
        message: "Could not check update preparation. Check the host status before retrying.",
      };
    }
    status = next;
  }
  return status;
}
