import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GitlabSignIn } from "./gitlabSignIn";
import { GlabLogin } from "./glabLogin";

const TOKEN = `glpat-${"Zq9Xw8Vt".repeat(4)}`;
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
 * `auth credential-helper`; `config path` names a config.yml whose
 * gitlab.acme.example entry holds `hostConfig`, as glab writes it.
 */
function fakeGlab(credential: string, hostConfig = ""): GlabLogin {
  const path = join(folder, "glab");
  writeFileSync(
    join(folder, "config.yml"),
    [
      "hosts:",
      "  gitlab.acme.example:",
      "    api_protocol: https",
      "    api_host: gitlab.acme.example",
      hostConfig,
    ].join("\n"),
  );
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      `echo "$@" >> "${folder}/runs"`,
      'if [ "$1" = "--version" ]; then echo "glab 1.140.0 (4f7fcdcd0)"; exit 0; fi',
      `if [ "$1" = "config" ]; then echo "${join(folder, "config.yml")}"; exit 0; fi`,
      credential,
    ].join("\n"),
  );
  chmodSync(path, 0o755);
  return new GlabLogin({
    resolveExecutable: () => path,
    workFolder: folder,
    inherited: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: folder },
    platform: "darwin",
    deadlineMs: 400,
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
    const fetch = vi.fn(async (_request: Request) =>
      Response.json({ error: "insufficient_granular_scope" }, { status: 403 }),
    );
    const reader = signIn(fakeGlab(success("https://gitlab.com")), fetch);
    await expect(reader.connection("gitlab.com", "acme/tools", signal)).resolves.toEqual({
      state: "signed-out",
      host: "gitlab.com",
      reason: "insufficient-scope",
      line: "The glab login on gitlab.com cannot read the GitLab API; it needs a token with read_api, or a fine-grained token with User, Metadata and Project read.",
      signInCommand: "glab auth login --hostname gitlab.com",
    });
    // A token that may read the version but not the user is refused the same way.
    const userRefused = vi.fn(async (request: Request) =>
      new URL(request.url).pathname.endsWith("/api/v4/user")
        ? new Response(null, { status: 403 })
        : Response.json({ version: "19.6.1-ee" }),
    );
    const partial = signIn(fakeGlab(success("https://gitlab.com")), userRefused);
    await expect(partial.connection("gitlab.com", "acme/tools", signal)).resolves.toMatchObject({
      state: "signed-out",
      reason: "insufficient-scope",
    });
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
      [
        success("https://gitlab.acme.example"),
        "    custom_headers:\n      - name: X-Proxy\n        valueFromEnv: PROXY_SECRET",
        "custom-headers",
      ],
      [
        success("https://gitlab.acme.example"),
        "    client_cert: /etc/client.pem",
        "client-certificate",
      ],
    ];
    for (const [credential, settings, reason] of cases) {
      const fetch = gitlabApi();
      const reader = signIn(fakeGlab(credential, settings), fetch);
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
});
