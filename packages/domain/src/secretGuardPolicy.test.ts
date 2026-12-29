import { describe, expect, it } from "vitest";
import {
  builtInProtectedFiles,
  commandPathWords,
  NO_PROTECTED_FILES_CHANGES,
  SECRET_REDACTION,
  expandProtectedPath,
  isHoldableSecretValue,
  protectedEntryDisplay,
  protectedEntryFor,
  protectedFileRefusal,
  redactSecrets,
  redactSecretsInValue,
  resolveProtectedFiles,
  secretAnswerCover,
  secretAnswerWord,
  serverProtectedPathPattern,
  windowsGuardPath,
} from "./secretGuardPolicy";

const HOME = "/Users/person";
const darwin = {
  platform: "darwin" as const,
  home: HOME,
  dataDirectory: `${HOME}/Library/Application Support/Octant`,
  runtimeDirectory: "/private/tmp/octant-501",
};
const guarded = resolveProtectedFiles(darwin, NO_PROTECTED_FILES_CHANGES);
const covered = (path: string, own: ReadonlyArray<string> = []) =>
  protectedEntryFor([path], guarded, own)?.ruleId;

// Fake credentials built at run time, in the shapes the redaction must know.
const fake = {
  anthropic: `sk-ant-api03-${"a".repeat(24)}`,
  github: `gh${"p"}_${"b".repeat(32)}`,
  awsKeyId: `AKIA${"C".repeat(16)}`,
  npm: `npm_${"d".repeat(36)}`,
  privateKey: `-----BEGIN OPENSSH ${"PRIVATE"} KEY-----\nAAAA\n-----END OPENSSH ${"PRIVATE"} KEY-----`,
  urlPassword: `pass${"word".repeat(3)}`,
};

describe("secret guard list", () => {
  it("protects SSH private keys and leaves config, known_hosts, and public keys readable", () => {
    expect(covered(`${HOME}/.ssh/id_ed25519`)).toBe("ssh-private-keys");
    expect(covered(`${HOME}/.ssh/id_rsa`)).toBe("ssh-private-keys");
    expect(covered(`${HOME}/.ssh/id_work_github`)).toBe("ssh-private-keys");
    expect(covered(`${HOME}/.ssh/deploy.pem`)).toBe("ssh-private-keys");
    expect(covered(`${HOME}/.ssh/keys/id_ecdsa`)).toBe("ssh-private-keys");
    expect(covered(`${HOME}/.ssh/id_ed25519.pub`)).toBeUndefined();
    expect(covered(`${HOME}/.ssh/id_rsa-cert.pub`)).toBeUndefined();
    expect(covered(`${HOME}/.ssh/config`)).toBeUndefined();
    expect(covered(`${HOME}/.ssh/known_hosts`)).toBeUndefined();
    expect(covered(`${HOME}/.ssh/agent.sock`)).toBeUndefined();
  });

  it("protects cloud, registry, and Git credential files but not their configuration", () => {
    expect(covered(`${HOME}/.aws/credentials`)).toBe("cloud-credentials");
    expect(covered(`${HOME}/.aws/sso/cache/token.json`)).toBe("cloud-credentials");
    expect(covered(`${HOME}/.aws/config`)).toBeUndefined();
    expect(covered(`${HOME}/.kube/config`)).toBe("cluster-configuration");
    expect(covered(`${HOME}/.docker/config.json`)).toBe("container-registry-sign-in");
    expect(covered(`${HOME}/.npmrc`)).toBe("package-registry-tokens");
    expect(covered(`${HOME}/.git-credentials`)).toBe("git-credential-files");
    expect(covered(`${HOME}/.netrc`)).toBe("git-credential-files");
    expect(covered(`${HOME}/.config/gh/hosts.yml`)).toBe("forge-cli-sign-in");
    expect(covered(`${HOME}/.gitconfig`)).toBeUndefined();
  });

  it("keeps the login keychain reachable for the keychain service and protects every other keychain file", () => {
    expect(covered(`${HOME}/Library/Keychains/login.keychain-db`)).toBeUndefined();
    expect(covered(`${HOME}/Library/Keychains/login.keychain-db-wal`)).toBeUndefined();
    expect(covered(`${HOME}/Library/Keychains/other.keychain-db`)).toBe("keychains-and-vaults");
    expect(covered(`${HOME}/Library/Keychains/ABCD-1234/keychain-2.db`)).toBe(
      "keychains-and-vaults",
    );
  });

  it("protects browser cookie and login stores in any profile", () => {
    const support = `${HOME}/Library/Application Support`;
    expect(covered(`${support}/Google/Chrome/Default/Cookies`)).toBe("browser-cookies-and-logins");
    expect(covered(`${support}/Google/Chrome/Profile 2/Login Data`)).toBe(
      "browser-cookies-and-logins",
    );
    expect(covered(`${support}/Firefox/Profiles/x.default/logins.json`)).toBe(
      "browser-cookies-and-logins",
    );
    expect(covered(`${support}/Google/Chrome/Default/Preferences`)).toBeUndefined();
  });

  it("protects desktop apps' stored session tokens and leaves ordinary app settings readable", () => {
    const support = `${HOME}/Library/Application Support`;
    expect(covered(`${support}/Slack/Cookies`)).toBe("browser-cookies-and-logins");
    expect(covered(`${support}/Slack/Local Storage/leveldb/000003.log`)).toBe(
      "browser-cookies-and-logins",
    );
    expect(covered(`${support}/discord/Local Storage/leveldb/000005.ldb`)).toBe(
      "browser-cookies-and-logins",
    );
    expect(covered(`${support}/Code/User/settings.json`)).toBeUndefined();
    expect(covered(`${support}/Slack/storage/root-state.json`)).toBeUndefined();

    const linux = resolveProtectedFiles(
      {
        platform: "linux" as const,
        home: "/home/person",
        dataDirectory: "/home/person/.local/share/octant",
        runtimeDirectory: "/run/user/1000/octant",
      },
      NO_PROTECTED_FILES_CHANGES,
    );
    const onLinux = (path: string) => protectedEntryFor([path], linux, [])?.ruleId;
    expect(onLinux("/home/person/.config/discord/Local Storage/leveldb/000005.ldb")).toBe(
      "browser-cookies-and-logins",
    );
    expect(onLinux("/home/person/.config/Code/User/settings.json")).toBeUndefined();
  });

  it("lets a runtime read its own sign-in and no other tool's", () => {
    const codexHome = `${HOME}/.codex`;
    expect(covered(`${HOME}/.codex/auth.json`)).toBe("provider-sign-ins");
    expect(covered(`${HOME}/.codex/auth.json`, [codexHome])).toBeUndefined();
    expect(covered(`${HOME}/.claude/.credentials.json`, [codexHome])).toBe("provider-sign-ins");
    const account = `${darwin.dataDirectory}/providers/codex/account-a`;
    expect(covered(`${account}/auth.json`, [account])).toBeUndefined();
    expect(covered(`${darwin.dataDirectory}/providers/codex/account-b/auth.json`, [account])).toBe(
      "provider-sign-ins",
    );
    // An own path never opens an SSH key or a cloud credential.
    expect(covered(`${HOME}/.ssh/id_rsa`, [HOME])).toBe("ssh-private-keys");
  });

  it("protects Octant's own secrets", () => {
    expect(covered(`${darwin.dataDirectory}/octant-bridge-secret`)).toBe("octant-credentials");
    expect(covered(`${darwin.runtimeDirectory}/host.secret`)).toBe("octant-credentials");
    const commandToken = `${darwin.dataDirectory}/harness/cloud-cli/google-command/access-token`;
    expect(covered(commandToken)).toBe("octant-credentials");
    expect(covered(commandToken, [`${darwin.dataDirectory}/harness`])).toBe("octant-credentials");
    expect(covered(`${darwin.dataDirectory}/octant.sqlite3`)).toBeUndefined();
  });

  it("drops a removed built-in group and adds the person's own paths", () => {
    const entries = resolveProtectedFiles(darwin, {
      added: ["~/secrets", "/opt/vault/token"],
      removed: ["cluster-configuration"],
    });
    expect(protectedEntryFor([`${HOME}/.kube/config`], entries)).toBeUndefined();
    expect(protectedEntryFor([`${HOME}/secrets/a.txt`], entries)?.ruleId).toBe("added");
    expect(protectedEntryFor(["/opt/vault/token"], entries)?.ruleId).toBe("added");
  });

  it("catches a link into a protected folder by its resolved form", () => {
    expect(
      protectedEntryFor([`${HOME}/project/key-link`, `${HOME}/.ssh/id_rsa`], guarded)?.ruleId,
    ).toBe("ssh-private-keys");
  });

  it("uses the Linux locations on Linux", () => {
    const linux = resolveProtectedFiles(
      { platform: "linux", home: "/home/person" },
      NO_PROTECTED_FILES_CHANGES,
    );
    expect(
      protectedEntryFor(["/home/person/.local/share/keyrings/login.keyring"], linux)?.ruleId,
    ).toBe("keychains-and-vaults");
    expect(
      protectedEntryFor(["/home/person/.config/google-chrome/Default/Cookies"], linux)?.ruleId,
    ).toBe("browser-cookies-and-logins");
  });

  describe("on Windows", () => {
    const WINDOWS_HOME = "C:\\Users\\Person";
    const win32 = resolveProtectedFiles(
      {
        platform: "win32",
        home: WINDOWS_HOME,
        dataDirectory: "C:\\Users\\Person\\AppData\\Local\\Octant",
      },
      NO_PROTECTED_FILES_CHANGES,
    );
    const windowsRule = (path: string, own: ReadonlyArray<string> = []) =>
      protectedEntryFor([path], win32, own)?.ruleId;

    it("protects the Windows credential stores, browser profiles, and app sign-ins", () => {
      expect(windowsRule("C:\\Users\\Person\\AppData\\Roaming\\Microsoft\\Credentials\\A1")).toBe(
        "keychains-and-vaults",
      );
      expect(windowsRule("C:\\Users\\Person\\AppData\\Roaming\\Microsoft\\Protect\\S-1-5\\k")).toBe(
        "keychains-and-vaults",
      );
      expect(windowsRule("C:\\Users\\Person\\AppData\\Local\\Microsoft\\Vault\\x")).toBe(
        "keychains-and-vaults",
      );
      expect(
        windowsRule(
          "C:\\Users\\Person\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Network\\Cookies",
        ),
      ).toBe("browser-cookies-and-logins");
      expect(
        windowsRule(
          "C:\\Users\\Person\\AppData\\Roaming\\Mozilla\\Firefox\\Profiles\\abc.default\\logins.json",
        ),
      ).toBe("browser-cookies-and-logins");
      expect(windowsRule("C:\\Users\\Person\\AppData\\Roaming\\Slack\\Local Storage\\x")).toBe(
        "browser-cookies-and-logins",
      );
      expect(windowsRule("C:\\Users\\Person\\AppData\\Roaming\\gcloud\\credentials.db")).toBe(
        "cloud-credentials",
      );
      expect(windowsRule("C:\\Users\\Person\\AppData\\Roaming\\GitHub CLI\\hosts.yml")).toBe(
        "forge-cli-sign-in",
      );
      expect(windowsRule("C:\\Users\\Person\\_netrc")).toBe("git-credential-files");
      expect(windowsRule("C:\\Users\\Person\\.ssh\\id_ed25519")).toBe("ssh-private-keys");
      expect(windowsRule("C:\\Users\\Person\\AppData\\Local\\Octant\\remote\\key")).toBe(
        "octant-credentials",
      );
    });

    it("matches whatever the letter case and slash direction, as Windows opens the file", () => {
      expect(windowsRule("c:/users/person/.SSH/ID_RSA")).toBe("ssh-private-keys");
      expect(windowsRule("C:\\USERS\\PERSON\\.aws\\Credentials")).toBe("cloud-credentials");
    });

    it("sees through the spellings Windows strips before it opens a file", () => {
      expect(windowsRule("C:\\Users\\Person\\.ssh\\id_rsa.")).toBe("ssh-private-keys");
      expect(windowsRule("C:\\Users\\Person\\.ssh\\id_rsa ")).toBe("ssh-private-keys");
      expect(windowsRule("C:\\Users\\Person\\.ssh\\id_rsa::$DATA")).toBe("ssh-private-keys");
      expect(windowsRule("C:\\Users\\Person\\project\\..\\.aws\\credentials")).toBe(
        "cloud-credentials",
      );
    });

    it("leaves ordinary files and readable SSH files alone", () => {
      expect(windowsRule("C:\\Users\\Person\\project\\README.md")).toBeUndefined();
      expect(windowsRule("C:\\Users\\Person\\.ssh\\id_rsa.pub")).toBeUndefined();
      expect(windowsRule("C:\\Users\\Person\\.ssh\\config")).toBeUndefined();
      expect(windowsRule("D:\\Users\\Person\\.aws\\credentials")).toBeUndefined();
    });

    it("lets a runtime read its own sign-in whatever its spelling", () => {
      expect(
        windowsRule("C:\\Users\\Person\\.codex\\auth.json", ["c:/users/person/.codex"]),
      ).toBeUndefined();
      expect(windowsRule("C:\\Users\\Person\\.claude\\.credentials.json")).toBe(
        "provider-sign-ins",
      );
    });

    it("shows the person each location home-relative", () => {
      const entry = protectedEntryFor(["C:\\Users\\Person\\_netrc"], win32);
      if (entry === undefined) throw new Error("expected _netrc to be protected");
      expect(protectedEntryDisplay(entry, WINDOWS_HOME)).toBe("~/_netrc");
    });
  });

  it("spells only a Windows drive-absolute path for the guard, never a share or device path", () => {
    expect(windowsGuardPath("C:\\Users\\Person\\.ssh\\id_rsa")).toBe(
      "/c:/users/person/.ssh/id_rsa",
    );
    expect(windowsGuardPath("c:/x/y/../z. ")).toBe("/c:/x/z");
    expect(windowsGuardPath("\\\\server\\share\\x")).toBeUndefined();
    expect(windowsGuardPath("\\\\?\\C:\\Users\\Person")).toBeUndefined();
    expect(windowsGuardPath("C:relative")).toBeUndefined();
    expect(windowsGuardPath("/home/person")).toBeUndefined();
  });

  it("refuses to expand a relative or root path", () => {
    expect(expandProtectedPath("~/x/", HOME)).toBe(`${HOME}/x`);
    expect(expandProtectedPath("relative", HOME)).toBeUndefined();
    expect(expandProtectedPath("/", HOME)).toBeUndefined();
  });
});

describe("secret guard refusal", () => {
  it("names the rule that refused and the channel to use instead", () => {
    const entry = protectedEntryFor([`${HOME}/.ssh/id_ed25519`], guarded);
    if (entry === undefined) throw new Error("expected the SSH key to be protected");
    const message = protectedFileRefusal(entry, HOME);
    expect(message).toContain("~/.ssh/id_* (not .pub)");
    expect(message).toContain("SSH private keys");
    expect(message).toContain("SSH agent");
    expect(message).toContain("with Strict on no command can open it");
    expect(message).toContain("Settings › Permissions › Protected files");
    expect(protectedEntryDisplay(entry, HOME)).toBe("~/.ssh/id_* (not .pub)");
  });
});

describe("secret redaction", () => {
  it("redacts known key formats wherever they appear", () => {
    const text = [
      `key ${fake.anthropic}`,
      `token ${fake.github}`,
      `aws ${fake.awsKeyId}`,
      `//registry.npmjs.org/:_authToken=${fake.npm}`,
      fake.privateKey,
      `https://user:${fake.urlPassword}@example.com/repo.git`,
    ].join("\n");
    const result = redactSecrets(text);
    expect(result.redacted).toBe(true);
    for (const leaked of Object.values(fake)) expect(result.text).not.toContain(leaked);
    expect(result.text).toContain(SECRET_REDACTION);
    expect(result.text).toContain("https://user:");
  });

  it("redacts GitLab's documented token prefixes and a PRIVATE-TOKEN header value", () => {
    const body = "Zq9Xw8Vt".repeat(3);
    for (const prefix of [
      "glpat",
      "gloas",
      "gldt",
      "glrt",
      "glrtr",
      "glcbt",
      "gljsrt",
      "glptt",
      "glft",
      "glimt",
      "glagent",
      "glwt",
      "glsoat",
      "glffct",
    ]) {
      const token = `${prefix}-${body}.01.0a1b2c3d4`;
      expect(redactSecrets(`token ${token} end`).text, prefix).toBe(
        `token ${SECRET_REDACTION} end`,
      );
    }
    expect(redactSecrets(`runner GR1348941${body} end`).text).toBe(
      `runner ${SECRET_REDACTION} end`,
    );
    const oauth = "4f".repeat(32);
    expect(redactSecrets(`PRIVATE-TOKEN: ${oauth}`).text).toBe(
      `PRIVATE-TOKEN: ${SECRET_REDACTION}`,
    );
    expect(redactSecrets(`job-token: ${oauth}`).text).toBe(`job-token: ${SECRET_REDACTION}`);
    expect(redactSecrets("GitLab tokens start with glpat- and a value").redacted).toBe(false);
  });

  it("redacts oat_ values whole, a trailing - included", () => {
    const token = `oat_${"0a".repeat(16)}_${"Q".repeat(42)}-`;
    expect(redactSecrets(`signed in with ${token} today`).text).toBe(
      `signed in with ${SECRET_REDACTION} today`,
    );
    expect(
      redactSecrets("Octant's app sign-ins start with oat_ and a connection id").redacted,
    ).toBe(false);
  });

  it("redacts an Octant agent key, even when its secret ends in a dash", () => {
    for (const key of [
      `oak_${"0f".repeat(16)}_${"Ab9_".repeat(10)}xY-`,
      `oak_${"a1".repeat(16)}_${"Z".repeat(43)}`,
    ]) {
      expect(redactSecrets(`OCTANT_AGENT_KEY=${key} next`).text).toBe(
        `OCTANT_AGENT_KEY=${SECRET_REDACTION} next`,
      );
    }
  });

  it("redacts a value the broker handed out even when it has no known shape", () => {
    expect(redactSecrets("export TOKEN=opaque-value-123", ["opaque-value-123"]).text).toBe(
      `export TOKEN=${SECRET_REDACTION}`,
    );
    expect(redactSecrets("short abc", ["abc"]).redacted).toBe(false);
  });

  it("redacts a PuTTY key and stays linear on repeated headers that never close", () => {
    const key = `PuTTY-User-Key-File-3: ssh-ed25519\nPrivate-Lines: 1\n${"h".repeat(40)}\nPrivate-MAC: ${"0a".repeat(16)}\nafter`;
    expect(redactSecrets(`before ${key}`).text).toBe(`before ${SECRET_REDACTION}\nafter`);
    const hostile = "PuTTY-User-Key-File-0:".repeat(50_000);
    const started = performance.now();
    const result = redactSecrets(hostile);
    expect(performance.now() - started).toBeLessThan(500);
    expect(result.text).toBe(SECRET_REDACTION);
  });

  it("expands a path with many repeated slashes in linear time", () => {
    const hostile = `/a${"/".repeat(100_000)}b${"/".repeat(100_000)}`;
    const started = performance.now();
    expect(expandProtectedPath(hostile, HOME)).toBe("/a/b");
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("leaves ordinary text alone and keeps unchanged values identical", () => {
    const value = { a: "ordinary output", list: ["git push origin main"] };
    expect(redactSecretsInValue(value)).toBe(value);
    expect(redactSecretsInValue({ output: fake.github })).toEqual({ output: SECRET_REDACTION });
  });
});

describe("what a card can say of a secret answer", () => {
  it("says it will be hidden only of one the host hides, or of a field still empty", () => {
    for (const typed of ["12345678", "secret7", "a1b2c3", "482 913", "", " "]) {
      expect(secretAnswerCover("Deploy token", typed), typed).toBe("hidden");
    }
    for (const typed of ["123456", "4821", "hunter", "ABCDEF"]) {
      expect(isHoldableSecretValue(typed), typed).toBe(false);
      expect(secretAnswerCover("Deploy token", typed), typed).toBe("too-short");
    }
  });

  it("promises nothing for one from a store, a one-time code or a PIN", () => {
    expect(secretAnswerCover("Deploy token", undefined)).toBe("unknown");
    for (const label of [
      "One-time code",
      "Verification code",
      "Passcode",
      "One-time password",
      "2FA token",
      "Two-factor token",
      "TOTP",
      "SIM PIN",
    ]) {
      for (const typed of ["", "12345678", undefined]) {
        expect(secretAnswerCover(label, typed), label).toBe("unknown");
      }
      expect(secretAnswerCover(label, "482913"), label).toBe("too-short");
    }
    for (const label of ["Code signing key", "Source code token", "Pinned key", "Client secret"]) {
      expect(secretAnswerCover(label, ""), label).toBe("hidden");
    }
  });
});

describe("the word for a secret answer", () => {
  it("is what its label calls it, and a secret when the label does not say", () => {
    for (const [label, word] of [
      ["Deploy token", "Token"],
      ["Password", "Password"],
      ["Key passphrase", "Password"],
      ["API key", "Key"],
      ["Verification code", "Code"],
      ["SIM PIN", "Code"],
      ["Client secret", "Secret"],
      ["Passordet ditt", "Secret"],
    ] as const) {
      expect(secretAnswerWord(false, label), label).toBe(word);
      expect(secretAnswerWord(true, label), label).toBe("Account password");
    }
  });
});

describe("paths a shell command names", () => {
  it("reads quoted, flag-prefixed, and redirected paths and leaves plain words out", () => {
    expect(
      commandPathWords(
        `cat "~/.ssh/id_ed25519" > out.txt; curl --data-binary=@/tmp/a https://x.test KEY=~/.netrc`,
      ),
    ).toEqual(["~/.ssh/id_ed25519", "/tmp/a", "https://x.test", "~/.netrc"]);
    expect(commandPathWords("git status")).toEqual([]);
    expect(commandPathWords("curl -T token --x=y https://x.test", { bareNames: true })).toEqual([
      "curl",
      "token",
      "https://x.test",
    ]);
  });
});

describe("the secret guard's list on a person's server", () => {
  const onServer = (path: string, choice = NO_PROTECTED_FILES_CHANGES) =>
    new RegExp(serverProtectedPathPattern(choice), "imu").test(path);

  it("protects every home entry of the list, on both platforms, below any folder", () => {
    for (const platform of ["darwin", "linux"] as const) {
      for (const rule of builtInProtectedFiles(platform)) {
        for (const entry of rule.entries) {
          if (entry.base !== "home" || entry.kind !== "path") continue;
          expect(onServer(`/home/deploy/${entry.path}`), entry.path).toBe(true);
          expect(onServer(`/root/${entry.path}/inside`), entry.path).toBe(true);
          expect(onServer(entry.path), entry.path).toBe(true);
        }
      }
    }
  });

  it("protects files the list names by pattern, at their depth", () => {
    expect(onServer("/home/d/.config/google-chrome/Default/Cookies")).toBe(true);
    expect(onServer("/home/d/.mozilla/firefox/abc.default/logins.json")).toBe(true);
    expect(onServer("/Users/d/Library/Keychains/ABC/keychain-2.db")).toBe(true);
    expect(onServer("/home/d/.config/a/b/c/d/e/f/Cookies")).toBe(false);
  });

  it("keeps the folders and key files a server has always refused", () => {
    for (const path of [
      "/srv/.ssh/config",
      "/srv/.aws/config",
      "/srv/.gnupg/x",
      "/srv/.kube/x",
      "/srv/.docker/x",
      "/srv/.config/gh/x",
      "/srv/tls/site.PEM",
      "/srv/a.key",
      "/srv/a.p12",
      "/srv/a.pfx",
      "/srv/a.ppk",
    ]) {
      expect(onServer(path), path).toBe(true);
    }
  });

  it("leaves a Project's ordinary files alone", () => {
    for (const path of [
      "/srv/app/src/main.ts",
      "/srv/app/credentials.md",
      "/srv/app/monkey",
      "/srv/app/.sshd/notes",
      "/srv/app/.config/gcloud/properties",
      "/srv/app/Cookies",
    ]) {
      expect(onServer(path), path).toBe(false);
    }
  });

  it("follows the person's additions and removed groups", () => {
    const choice = { added: ["~/notes/plan", "/etc/app/token", "relative"], removed: [] as const };
    expect(onServer("/home/d/notes/plan/a", choice)).toBe(true);
    expect(onServer("/etc/app/token", choice)).toBe(true);
    expect(onServer("/srv/etc/app/token", choice)).toBe(false);
    expect(onServer("/srv/relative", choice)).toBe(false);
    const removed = { added: [], removed: ["ssh-private-keys", "cloud-credentials"] } as const;
    expect(onServer("/home/d/.ssh/id_ed25519", removed)).toBe(false);
    expect(onServer("/home/d/.aws/credentials", removed)).toBe(false);
    expect(onServer("/home/d/.netrc", removed)).toBe(true);
  });

  it("matches nothing when the person removed every group", () => {
    const choice = {
      added: [],
      removed: builtInProtectedFiles("linux").map((rule) => rule.id),
    };
    expect(onServer("/home/d/.netrc", choice)).toBe(false);
    expect(serverProtectedPathPattern(choice)).toBe("^$");
  });

  it("stays a pattern every grep reads: no JavaScript-only syntax", () => {
    expect(serverProtectedPathPattern(NO_PROTECTED_FILES_CHANGES)).not.toMatch(/\(\?|\\d|\\w/);
  });
});
