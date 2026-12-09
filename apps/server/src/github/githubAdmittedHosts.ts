import type { GithubProfileList } from "@octant/contracts";

/** The window `GithubCapabilityService` already caches its probes for. */
const ADMITTED_HOSTS_TTL_MS = 30_000;
const PROFILES_TIMEOUT_MS = 15_000;

/**
 * The profile states that admit a host. `non-https` and `insecure-storage`
 * admit it too: the state is shown to the person, never used to refuse, as
 * github.com has no profile check either. `error` and `unavailable` admit
 * nothing.
 */
const ADMITTING_STATES: ReadonlySet<string> = new Set(["ready", "non-https", "insecure-storage"]);

/**
 * The GitHub Enterprise hosts a Project's remote may connect on: every host
 * whose active `gh` profile is in an admitting state. Recognised GitHub hosts
 * (github.com, `*.ghe.com`, a host labelled `github`) connect without it; see
 * `isRecognisedGithubHost`.
 *
 * Repository resolvers are synchronous, so they read the last answer. A read
 * older than thirty seconds starts one background read of `gh auth status`;
 * no caller ever waits for it. Until the first answer only recognised hosts
 * connect, and a failed read admits nothing.
 */
export class GithubAdmittedHosts {
  readonly #profiles: (signal: AbortSignal) => Promise<GithubProfileList>;
  readonly #now: () => number;
  readonly #onChanged: (() => void) | undefined;
  #hosts: ReadonlySet<string> = new Set();
  #readAt: number | undefined;
  #reading: Promise<void> | undefined;

  constructor(options: {
    readonly profiles: (signal: AbortSignal) => Promise<GithubProfileList>;
    readonly now?: () => number;
    /** Called when the admitted hosts change, so Project summaries can refresh. */
    readonly onChanged?: () => void;
  }) {
    this.#profiles = options.profiles;
    this.#now = options.now ?? Date.now;
    this.#onChanged = options.onChanged;
  }

  /** The hosts the last read admitted; starts a background read when it is stale. */
  current(): ReadonlySet<string> {
    const readAt = this.#readAt;
    if (
      this.#reading === undefined &&
      (readAt === undefined || this.#now() - readAt >= ADMITTED_HOSTS_TTL_MS)
    ) {
      this.#reading = this.#read().finally(() => {
        this.#reading = undefined;
      });
    }
    return this.#hosts;
  }

  /** Settles once the hosts have been read at least once, starting that read if needed. */
  async firstRead(): Promise<void> {
    if (this.#readAt !== undefined) return;
    this.current();
    await this.#reading;
  }

  /** Settles once a background read in flight has finished. */
  async idle(): Promise<void> {
    await this.#reading;
  }

  async #read(): Promise<void> {
    let admitted: ReadonlySet<string>;
    try {
      admitted = admittedHosts(await this.#profiles(AbortSignal.timeout(PROFILES_TIMEOUT_MS)));
    } catch {
      admitted = new Set();
    }
    this.#readAt = this.#now();
    const changed =
      admitted.size !== this.#hosts.size || [...admitted].some((host) => !this.#hosts.has(host));
    this.#hosts = admitted;
    if (changed) this.#onChanged?.();
  }
}

function admittedHosts(list: GithubProfileList): ReadonlySet<string> {
  if (list.status === "unavailable") return new Set();
  return new Set(
    list.profiles
      .filter((profile) => profile.active && ADMITTING_STATES.has(profile.state))
      .map((profile) => profile.host.toLowerCase()),
  );
}
