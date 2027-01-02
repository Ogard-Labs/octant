import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GitlabSignIn } from "./gitlabSignIn";
import { GlabLogin } from "./glabLogin";

const TOKEN = `glpat-${"Zq9Xw8Vt".repeat(4)}`;
const FILE_TOKEN = `glpat-${"Fl4Ke3Yw".repeat(4)}`;
const signal = new AbortController().signal;

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "octant-gitlab-sign-in-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

/**
 * A fake glab. `credential` is the shell body that answers
 * `auth credential-helper`; `config get client_cert` prints `clientCert`. Its
 * config folder holds a config.yml with a token, as glab writes one when the
 * keyring is unavailable: Octant never opens it.
 */
function fakeGlab(credential: string, clientCert = ""): GlabLogin {
  const path = join(folder, "glab");
  const configFolder = join(folder, "glab-config");
  mkdirSync(configFolder, { recursive: true });
  writeFileSync(
    join(configFolder, "config.yml"),
    [
      "hosts:",
      "  gitlab.acme.example:",
      "    api_protocol: https",
      "    api_host: gitlab.acme.example",
      `    token: ${FILE_TOKEN}`,
    ].join("\n"),
  );
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      `echo "$@" >> "${folder}/runs"`,
      'if [ "$1" = "--version" ]; then echo "glab 1.140.0 (4f7fcdcd0)"; exit 0; fi',
      `if [ "$1" = "config" ]; then printf '%s' "${clientCert}"; exit 0; fi`,
      credential,
    ].join("\n"),
  );
  chmodSync(path, 0o755);
  return new GlabLogin({
    resolveExecutable: () => path,
    workFolder: folder,
    inherited: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: folder,
      GLAB_CONFIG_DIR: configFolder,
    },
    platform: "darwin",
    // The first launch of a fresh script can take over 400 ms on macOS.
    deadlineMs: 1_000,
  });
}

const success = (instanceUrl: string, kind = "pat") =>
  `echo '{"type":"success","instance_url":"${instanceUrl}","token":{"type":"${kind}","token":"${TOKEN}"}}'`;

const runs = () =>
  existsSync(join(folder, "runs"))
    ? readFileSync(join(folder, "runs"), "utf8").trim().split("\n")
    : [];

function gitlabApi(version = "19.6.1-ee", login = "ada") {
  return vi.fn(async (request: Request) => {
    const path = new URL(request.url).pathname;
    if (path.endsWith("/api/v4/version")) return Response.json({ version, revision: "abc" });
    if (path.endsWith("/api/v4/user")) return Response.json({ username: login });
    return new Response(null, { status: 404 });
  });
}

function signIn(
  login: GlabLogin,
  fetch = gitlabApi(),
  otherForgeClaims = (_host: string) => false,
) {
  return new GitlabSignIn({ login, fetch, otherForgeClaims });
}

describe("GitLab sign-in", () => {
  it("shows a connected host with its login, GitLab version and token kind", async () => {
    const fetch = gitlabApi();
    const reader = signIn(fakeGlab(success("https://gitlab.acme.example")), fetch);
    await expect(
      reader.connection("gitlab.acme.example", "platform/tools", signal),
    ).resolves.toEqual({
      state: "connected",
      host: "gitlab.acme.example",
      login: "ada",
      gitlabVersion: "19.6",
      tokenKind: "pat",
      encrypted: true,
      line: "Signed in to gitlab.acme.example as @ada",
    });
    // The version is asked with the person's login, once per cache window.
    expect(fetch.mock.calls[0]?.[0].headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    await reader.connection("gitlab.acme.example", "platform/tools", signal);
    expect(
      fetch.mock.calls.filter(([request]) => request.url.endsWith("/api/v4/version")),
    ).toHaveLength(1);
  });

  it("reads the login only through glab's own commands and never a glab file", async () => {
    const fetch = gitlabApi();
    const reader = signIn(fakeGlab(success("https://gitlab.acme.example")), fetch);
    await expect(
      reader.connection("gitlab.acme.example", "platform/tools", signal),
    ).resolves.toMatchObject({ state: "connected" });
    expect(new Set(runs())).toEqual(
      new Set([
        "--version",
        "auth credential-helper --repo https://gitlab.acme.example/platform/tools",
        "config get client_cert --host gitlab.acme.example",
      ]),
    );
    // The token glab keeps in its config file reaches no request.
    const sent = fetch.mock.calls.map(([request]) => request.headers.get("authorization"));
    expect(sent.every((header) => header === `Bearer ${TOKEN}`)).toBe(true);
    expect(JSON.stringify(sent)).not.toContain(FILE_TOKEN);
  });

  it("a self-managed host with no glab login shows signed out with the sign-in command", async () => {
    const reader = signIn(
      fakeGlab(`echo '{"type":"error","code":"not_authenticated","host":"gitlab.acme.example"}'`),
    );
    await expect(
      reader.connection("gitlab.acme.example", "platform/tools", signal),
    ).resolves.toEqual({
      state: "signed-out",
      host: "gitlab.acme.example",
      reason: "no-login",
      line: "Not signed in to gitlab.acme.example.",
      signInCommand: "glab auth login --hostname gitlab.acme.example",
    });
    await expect(
      reader.callSignIn("gitlab.acme.example", "platform/tools", signal),
    ).resolves.toEqual({ status: "refused", reason: "signed-out" });
  });

  it("names no host for one that is neither GitLab's by name nor glab's, a look-alike included", async () => {
    const reader = signIn(fakeGlab(`echo '{"type":"error","code":"not_authenticated"}'`));
    for (const host of ["code.acme.example", "gitlab.com.evil.com"]) {
      const row = await reader.connection(host, "platform/tools", signal);
      expect(row).toMatchObject({ state: "unconnected", reason: "unknown-host" });
      expect(row).not.toHaveProperty("host");
      expect(row).not.toHaveProperty("signInCommand");
      expect(row.line).not.toContain(host);
    }
  });

  it("an instance older than the floor stays unconnected and says which version it needs", async () => {
    const reader = signIn(
      fakeGlab(success("https://gitlab.acme.example")),
      gitlabApi("18.11.2-ee"),
    );
    await expect(
      reader.connection("gitlab.acme.example", "platform/tools", signal),
    ).resolves.toEqual({
      state: "too-old",
      host: "gitlab.acme.example",
      gitlabVersion: "18.11",
      line: "gitlab.acme.example runs GitLab 18.11. Octant needs 19.4 or later.",
    });
    await expect(
      reader.callSignIn("gitlab.acme.example", "platform/tools", signal),
    ).resolves.toEqual({ status: "refused", reason: "failed" });
  });

  it("a glab login that cannot read the GitLab API shows signed out and names the token it needs", async () => {
    for (const error of ["insufficient_scope", "insufficient_granular_scope"]) {
      const fetch = vi.fn(async (_request: Request) =>
        Response.json(
          { error, error_description: "The request requires higher privileges." },
          { status: 403 },
        ),
      );
      const reader = signIn(fakeGlab(success("https://gitlab.com")), fetch);
      await expect(reader.connection("gitlab.com", "acme/tools", signal), error).resolves.toEqual({
        state: "signed-out",
        host: "gitlab.com",
        reason: "insufficient-scope",
        line: "The glab login on gitlab.com cannot read the GitLab API; it needs a token with read_api, or a fine-grained token with User, Metadata and Project read.",
        signInCommand: "glab auth login --hostname gitlab.com",
      });
    }
    // A token that may read the version but not the user is refused the same way.
    const userRefused = vi.fn(async (request: Request) =>
      new URL(request.url).pathname.endsWith("/api/v4/user")
        ? Response.json({ error: "insufficient_scope" }, { status: 403 })
        : Response.json({ version: "19.6.1-ee" }),
    );
    const partial = signIn(fakeGlab(success("https://gitlab.com")), userRefused);
    await expect(partial.connection("gitlab.com", "acme/tools", signal)).resolves.toMatchObject({
      state: "signed-out",
      reason: "insufficient-scope",
    });
  });

  it("a 403 that is not GitLab's scope refusal, such as a proxy's page, shows Octant could not reach GitLab", async () => {
    const page = () =>
      new Response("<html><body>Access denied by the firewall</body></html>", {
        status: 403,
        headers: { "content-type": "text/html" },
      });
    const versionRefused = signIn(
      fakeGlab(success("https://gitlab.acme.example")),
      vi.fn(async (_request: Request) => page()),
    );
    await expect(
      versionRefused.connection("gitlab.acme.example", "platform/tools", signal),
    ).resolves.toEqual({
      state: "unconnected",
      host: "gitlab.acme.example",
      reason: "unreachable",
      line: "Octant could not reach GitLab on gitlab.acme.example.",
    });
    const userRefused = signIn(
      fakeGlab(success("https://gitlab.acme.example")),
      vi.fn(async (request: Request) =>
        new URL(request.url).pathname.endsWith("/api/v4/user")
          ? page()
          : Response.json({ version: "19.6.1-ee" }),
      ),
    );
    await expect(
      userRefused.connection("gitlab.acme.example", "platform/tools", signal),
    ).resolves.toMatchObject({ state: "unconnected", reason: "unreachable" });
    // A GitLab-shaped body past the read bound is not trusted as a scope refusal.
    const oversized = signIn(
      fakeGlab(success("https://gitlab.acme.example")),
      vi.fn(async (_request: Request) =>
        Response.json(
          { error: "insufficient_scope", padding: "x".repeat(32 * 1024) },
          { status: 403 },
        ),
      ),
    );
    await expect(
      oversized.connection("gitlab.acme.example", "platform/tools", signal),
    ).resolves.toMatchObject({ state: "unconnected", reason: "unreachable" });
  });

  it("a keyring that hangs ends the read at its deadline and shows signed out", async () => {
    const reader = signIn(fakeGlab("exec sleep 600"));
    const started = Date.now();
    await expect(reader.connection("gitlab.com", "acme/tools", signal)).resolves.toMatchObject({
      state: "signed-out",
      host: "gitlab.com",
      reason: "timeout",
      signInCommand: "glab auth login --hostname gitlab.com",
    });
    expect(Date.now() - started).toBeLessThan(3_000);
    // Whoever reads GitLab meanwhile is not told that nobody is signed in, on a host
    // whose name does not say GitLab either.
    for (const host of ["gitlab.com", "code.acme.example"]) {
      await expect(reader.callSignIn(host, "acme/tools", signal), host).resolves.toEqual({
        status: "refused",
        reason: "timeout",
      });
    }
  });

  it("an altssh.gitlab.com remote resolves to gitlab.com", async () => {
    const reader = signIn(fakeGlab(success("https://gitlab.com")));
    await expect(
      reader.connection("altssh.gitlab.com", "acme/tools", signal),
    ).resolves.toMatchObject({ state: "connected", host: "gitlab.com" });
    expect(runs()).toContain("auth credential-helper --repo https://gitlab.com/acme/tools");
  });

  it("an untrusted certificate leaves the host unconnected and names the TLS error and the fix", async () => {
    const fetch = vi.fn(async (_request: Request): Promise<Response> => {
      throw new TypeError("fetch failed", { cause: { code: "SELF_SIGNED_CERT_IN_CHAIN" } });
    });
    const reader = signIn(fakeGlab(success("https://gitlab.acme.example")), fetch);
    await expect(
      reader.connection("gitlab.acme.example", "platform/tools", signal),
    ).resolves.toEqual({
      state: "unconnected",
      host: "gitlab.acme.example",
      reason: "untrusted-certificate",
      line: "The certificate of gitlab.acme.example is not trusted (SELF_SIGNED_CERT_IN_CHAIN); add its certificate authority to the system store.",
    });
  });

  it("leaves a host unconnected when glab's login cannot act for the person here", async () => {
    const cases: ReadonlyArray<readonly [string, string, string]> = [
      [success("https://api.gitlab.acme.example"), "", "different-api-host"],
      [
        `echo '{"type":"success","instance_url":"https://gitlab.acme.example","token":{"type":"job-token","token":"x"}}'`,
        "",
        "job-token",
      ],
      [success("https://gitlab.acme.example"), "/etc/client.pem", "client-certificate"],
    ];
    for (const [credential, clientCert, reason] of cases) {
      const fetch = gitlabApi();
      const reader = signIn(fakeGlab(credential, clientCert), fetch);
      await expect(
        reader.connection("gitlab.acme.example", "platform/tools", signal),
        reason,
      ).resolves.toMatchObject({ state: "unconnected", host: "gitlab.acme.example", reason });
      expect(fetch, reason).not.toHaveBeenCalled();
    }
  });

  it("a host another forge claims is unconnected and glab is not asked", async () => {
    const reader = signIn(
      fakeGlab(success("https://gitlab.acme.example")),
      gitlabApi(),
      () => true,
    );
    await expect(
      reader.connection("gitlab.acme.example", "platform/tools", signal),
    ).resolves.toMatchObject({ state: "unconnected", reason: "two-forges" });
    expect(runs()).toEqual([]);
  });

  it("follows a plain http instance as glab does and reports it as not encrypted", async () => {
    const fetch = gitlabApi();
    const reader = signIn(fakeGlab(success("http://gitlab.acme.example/gitlab")), fetch);
    await expect(
      reader.connection("gitlab.acme.example", "platform/tools", signal),
    ).resolves.toMatchObject({ state: "connected", encrypted: false });
    expect(fetch.mock.calls[0]?.[0].url).toBe("http://gitlab.acme.example/gitlab/api/v4/version");
  });

  it("a self-managed HTTPS remote with no glab login reads signed out, and a look-alike stays unresolved", async () => {
    const reader = signIn(fakeGlab(`echo '{"type":"error","code":"not_authenticated"}'`));
    const https = (host: string) => ({ host, path: "platform/app", transport: "https" }) as const;

    await expect(reader.repositoryOf(https("gitlab.acme.example"), signal)).resolves.toEqual({
      status: "signed-out",
      host: "gitlab.acme.example",
    });
    for (const host of ["gitlab.com.evil.com", "code.acme.example"]) {
      await expect(reader.repositoryOf(https(host), signal), host).resolves.toBeUndefined();
    }
  });

  it("a glab that hangs has not said whose address it is", async () => {
    const reader = signIn(fakeGlab("exec sleep 600"));
    for (const transport of ["https", "ssh"] as const) {
      await expect(
        reader.repositoryOf({ host: "code.acme.example", path: "team/app", transport }, signal),
      ).resolves.toEqual({ status: "unanswered" });
    }
  });

  it("an SSH remote on a host GitLab does not claim names a project only where glab holds a login", async () => {
    const ssh = (host: string) => ({ host, path: "team/app", transport: "ssh" }) as const;

    const signedOut = signIn(fakeGlab(`echo '{"type":"error","code":"not_authenticated"}'`));
    await expect(signedOut.repositoryOf(ssh("bitbucket.org"), signal)).resolves.toBeUndefined();
    // gitlab.com and a gitlab-named host need no login to name their project.
    await expect(signedOut.repositoryOf(ssh("gitlab.acme.example"), signal)).resolves.toEqual({
      status: "resolved",
      host: "gitlab.acme.example",
      path: "team/app",
    });

    rmSync(join(folder, "runs"), { force: true });
    const signedIn = signIn(fakeGlab(success("https://code.acme.example")));
    await expect(signedIn.repositoryOf(ssh("code.acme.example"), signal)).resolves.toEqual({
      status: "resolved",
      host: "code.acme.example",
      path: "team/app",
    });
  });
});
