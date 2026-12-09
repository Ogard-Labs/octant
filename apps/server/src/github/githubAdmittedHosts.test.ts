import type { GithubProfileList } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { GhAuthenticationPort } from "./ghAuthenticationPort";
import { GithubAdmittedHosts } from "./githubAdmittedHosts";
import { GithubCapabilityService } from "./githubCapabilityService";

type Profile = GithubProfileList["profiles"][number];

function profile(host: string, state: Profile["state"], active = true): Profile {
  return { host, login: "dev", active, gitProtocol: "https", scopes: [], state };
}

async function settled(hosts: GithubAdmittedHosts): Promise<ReadonlySet<string>> {
  hosts.current();
  await hosts.idle();
  return hosts.current();
}

describe("GithubAdmittedHosts", () => {
  it("admits Enterprise hosts from gh's stored profiles while an ambient token is set, and none when gh cannot be read", async () => {
    const command = {
      run: vi.fn(async () => ({
        exitCode: 0,
        stdout: JSON.stringify({
          hosts: {
            "ghe.acme.internal": [
              { login: "corp_dev", active: true, tokenSource: "keyring", gitProtocol: "https" },
            ],
          },
        }),
      })),
    };
    const capability = new GithubCapabilityService(
      new GhAuthenticationPort({ command, inheritedEnvironment: { GH_TOKEN: "ghp_secret" } }),
    );
    const withToken = new GithubAdmittedHosts({
      profiles: (signal) => capability.profiles(signal),
    });
    expect([...(await settled(withToken))]).toEqual(["ghe.acme.internal"]);

    const unreadable = new GithubAdmittedHosts({
      profiles: async () => ({ status: "unavailable", profiles: [] }),
    });
    expect([...(await settled(unreadable))]).toEqual([]);
    const failing = new GithubAdmittedHosts({
      profiles: async () => {
        throw new Error("gh missing");
      },
    });
    expect([...(await settled(failing))]).toEqual([]);
  });

  it("admits a host while its active profile is ready, non-https or insecure-storage", async () => {
    const hosts = new GithubAdmittedHosts({
      profiles: async () => ({
        status: "ready",
        profiles: [
          profile("ready.example.com", "ready"),
          profile("ssh.example.com", "non-https"),
          profile("plain.example.com:8443", "insecure-storage"),
        ],
      }),
    });
    expect([...(await settled(hosts))].sort()).toEqual([
      "plain.example.com:8443",
      "ready.example.com",
      "ssh.example.com",
    ]);
  });

  it("admits no host whose active profile is in error or unavailable", async () => {
    const hosts = new GithubAdmittedHosts({
      profiles: async () => ({
        status: "ready",
        profiles: [
          profile("broken.example.com", "error"),
          profile("odd.example.com", "unavailable"),
          // Only the active login counts: gh acts as it and no other.
          profile("inactive.example.com", "ready", false),
          profile("inactive.example.com", "error"),
        ],
      }),
    });
    expect([...(await settled(hosts))]).toEqual([]);
  });

  it("answers from the last read at once and reads gh again only after thirty seconds", async () => {
    let now = 0;
    const profiles = vi.fn(
      async (): Promise<GithubProfileList> => ({
        status: "ready",
        profiles: [profile("ghe.example.com", "ready")],
      }),
    );
    const hosts = new GithubAdmittedHosts({ profiles, now: () => now });
    // Until the first answer, nothing beyond the recognised hosts.
    expect(hosts.current().size).toBe(0);
    await hosts.idle();
    expect([...hosts.current()]).toEqual(["ghe.example.com"]);
    now = 29_999;
    hosts.current();
    await hosts.idle();
    expect(profiles).toHaveBeenCalledTimes(1);
    now = 30_000;
    hosts.current();
    hosts.current();
    await hosts.idle();
    expect(profiles).toHaveBeenCalledTimes(2);
  });
});
