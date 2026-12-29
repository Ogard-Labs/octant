import type { LinkedWorkerPort } from "./linkedWorkers";

/** Workers on linked computers, whose starts and polls the test decides. */
export function fakeLinkedWorkers(port: Partial<LinkedWorkerPort> = {}): LinkedWorkerPort {
  return {
    replay: () => undefined,
    openCount: () => 0,
    start: async () => ({ result: {}, isError: true }),
    roster: () => [],
    refresh: async () => [],
    saw: () => undefined,
    hasComputers: () => true,
    ...port,
  };
}
