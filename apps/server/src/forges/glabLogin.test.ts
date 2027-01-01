import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GlabLogin, glabEnvironment } from "./glabLogin";

const TOKEN = `glpat-${"Zq9Xw8Vt".repeat(4)}`;

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "octant-glab-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

/**
 * A fake glab: `--version` prints its version; anything else runs `body`. A file
 * named `hang` keeps the next `--version` from answering, and is gone once it does.
 */
function fakeGlab(body: string, version = "1.140.0"): string {
  const path = join(folder, "glab");
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      `echo run >> "${folder}/runs"`,
      `if [ "$1" = "--version" ] && rm "${folder}/hang" 2>/dev/null; then exec sleep 600; fi`,
      `if [ "$1" = "--version" ]; then echo "glab ${version} (4f7fcdcd0)"; exit 0; fi`,
      body,
    ].join("\n"),
  );
  chmodSync(path, 0o755);
  return path;
}

function login(
  executable: string,
  options: { readonly deadlineMs?: number; readonly now?: () => number } = {},
) {
  return new GlabLogin({
    resolveExecutable: () => executable,
    workFolder: folder,
    inherited: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: folder,
      GITLAB_TOKEN: "glpat-inheritedinheritedinherited",
      GITLAB_HOST: "elsewhere.example",
      GL_HOST: "elsewhere.example",
      GLAB_DEBUG_HTTP: "1",
      GLAB_DEBUG: "1",
      GLAB_IS_OAUTH2: "true",
      GITLAB_API_HOST: "elsewhere.example",
      GLAB_ENABLE_CI_AUTOLOGIN: "true",
      GITLAB_CI: "true",
      CI_JOB_TOKEN: "job-token-value",
      GLAB_CONFIG_DIR: join(folder, "config"),
    },
    platform: "darwin",
    ...options,
  });
}

const runs = () =>
  existsSync(join(folder, "runs"))
    ? readFileSync(join(folder, "runs"), "utf8").trim().split("\n").length
    : 0;

describe("glab login", () => {
  it("Octant's own glab runs see no inherited GitLab, CI or debug variable", async () => {
    const glab = fakeGlab(
      `env > "${folder}/env"; cat > "${folder}/stdin" 2>&1; echo '{"type":"error","code":"not_authenticated","host":"gitlab.com"}'`,
    );
    const read = await login(glab).readCredential(
      "gitlab.com",
      "acme/tools",
      AbortSignal.timeout(5_000),
    );
    expect(read).toEqual({ status: "signed-out", code: "not_authenticated" });
    const seen = readFileSync(join(folder, "env"), "utf8");
    for (const name of [
      "GITLAB_TOKEN",
      "GITLAB_HOST",
      "GL_HOST",
      "GLAB_DEBUG_HTTP",
      "GLAB_DEBUG",
      "GLAB_IS_OAUTH2",
      "GITLAB_API_HOST",
      "GLAB_ENABLE_CI_AUTOLOGIN",
      "GITLAB_CI",
      "CI_JOB_TOKEN",
    ]) {
      expect(seen, name).not.toMatch(new RegExp(`^${name}=`, "m"));
    }
    for (const line of [
      "GLAB_NO_PROMPT=1",
      "GLAB_SEND_TELEMETRY=0",
      "GLAB_CHECK_UPDATE=false",
      "NO_COLOR=1",
      `GLAB_CONFIG_DIR=${join(folder, "config")}`,
    ]) {
      expect(seen).toContain(line);
    }
    // stdin is closed: the child reads nothing and never waits on a prompt.
    expect(readFileSync(join(folder, "stdin"), "utf8")).toBe("");
  });

  it("passes only the allowlist, with the platform's own folders", () => {
    expect(
      glabEnvironment(
        { PATH: "/bin", APPDATA: "C:\\a", SystemRoot: "C:\\w", GITLAB_TOKEN: "x" },
        "win32",
      ),
    ).toEqual({
      PATH: "/bin",
      APPDATA: "C:\\a",
      SystemRoot: "C:\\w",
      GLAB_NO_PROMPT: "1",
      GLAB_SEND_TELEMETRY: "0",
      GLAB_CHECK_UPDATE: "false",
      NO_COLOR: "1",
    });
    expect(glabEnvironment({ APPDATA: "C:\\a" }, "darwin")).not.toHaveProperty("APPDATA");
  });

  it("reads a stored login and asks for the project's own repository", async () => {
    const glab = fakeGlab(
      `echo "$@" > "${folder}/args"; echo '{"type":"success","instance_url":"https://gitlab.com","token":{"type":"pat","token":"${TOKEN}"}}'`,
    );
    const read = await login(glab).readCredential(
      "gitlab.com",
      "acme/platform/tools",
      AbortSignal.timeout(5_000),
    );
    expect(read).toMatchObject({
      status: "read",
      instanceUrl: "https://gitlab.com",
      kind: "pat",
      token: TOKEN,
    });
    expect(readFileSync(join(folder, "args"), "utf8").trim()).toBe(
      "auth credential-helper --repo https://gitlab.com/acme/platform/tools",
    );
    if (read.status === "read") read.release();
  });

  it("parses the answer and never trusts the exit code alone", async () => {
    const cases: ReadonlyArray<readonly [string, unknown]> = [
      [
        `echo '{"type":"error","code":"refresh_failed"}'`,
        { status: "signed-out", code: "refresh_failed" },
      ],
      [
        `echo '{"type":"error","code":"keyring_unavailable"}'`,
        { status: "signed-out", code: "keyring_unavailable" },
      ],
      [`echo '{"type":"error","code":"invalid_repo_override"}'; exit 1`, { status: "failed" }],
      [`echo 'not json'`, { status: "failed" }],
      [
        `echo '{"type":"success","instance_url":"https://gitlab.com","token":{"type":"job-token","token":"x"}}'`,
        { status: "job-token" },
      ],
      [
        `echo '{"type":"success","instance_url":"https://gitlab.com","token":{"type":"pat","token":"${TOKEN}"}}'; exit 3`,
        { status: "failed" },
      ],
    ];
    for (const [body, expected] of cases) {
      const read = await login(fakeGlab(body)).readCredential(
        "gitlab.com",
        "acme/tools",
        AbortSignal.timeout(5_000),
      );
      expect(read, body).toEqual(expected);
    }
  });

  it("ends a hung glab run at its deadline and does not ask that host again for a while", async () => {
    const glab = fakeGlab(`echo $$ > "${folder}/pid"; exec sleep 600`);
    const reader = login(glab, { deadlineMs: 1_000 });
    const started = Date.now();
    const read = await reader.readCredential(
      "gitlab.com",
      "acme/tools",
      AbortSignal.timeout(5_000),
    );
    expect(read).toEqual({ status: "timeout" });
    expect(Date.now() - started).toBeLessThan(3_000);
    const pid = Number(readFileSync(join(folder, "pid"), "utf8").trim());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(() => process.kill(pid, 0)).toThrow();
    // The host is not asked again for a while, so a hung keyring hangs no later read.
    const before = runs();
    expect(
      await reader.readCredential("gitlab.com", "acme/tools", AbortSignal.timeout(5_000)),
    ).toEqual({ status: "timeout" });
    expect(runs()).toBe(before);
  });

  it("reads already queued behind a hung run start no glab once that run times out", async () => {
    const glab = fakeGlab(`exec sleep 600`);
    const reader = login(glab, { deadlineMs: 1_000 });
    await reader.version();
    const before = runs();
    const started = Date.now();
    const reads = await Promise.all(
      Array.from({ length: 3 }, () =>
        reader.readCredential("gitlab.com", "acme/tools", AbortSignal.timeout(5_000)),
      ),
    );
    expect(reads).toEqual(Array.from({ length: 3 }, () => ({ status: "timeout" })));
    expect(runs() - before).toBe(1);
    expect(Date.now() - started).toBeLessThan(1_200);
  });

  it("asks glab itself whether a host uses a client certificate and reads no glab file", async () => {
    // glab prints the path, exit 0, when client_cert is set and nothing when it
    // is not (checked live with glab 1.140.0 on 2026-12-16).
    const glab = fakeGlab(
      [
        `echo "$@" >> "${folder}/args"`,
        'if [ "$5" = "cert.example.com" ]; then echo /nonexistent/dummy-client.pem; fi',
        "exit 0",
      ].join("\n"),
    );
    const reader = login(glab);
    await expect(reader.usesClientCertificate("cert.example.com")).resolves.toBe(true);
    await expect(reader.usesClientCertificate("plain.example.com")).resolves.toBe(false);
    expect(readFileSync(join(folder, "args"), "utf8").trim().split("\n")).toEqual([
      "config get client_cert --host cert.example.com",
      "config get client_cert --host plain.example.com",
    ]);
  });

  it("reads a host as using no client certificate when glab's answer fails", async () => {
    const reader = login(fakeGlab(`echo /etc/client.pem; exit 1`));
    await expect(reader.usesClientCertificate("gitlab.example.com")).resolves.toBe(false);
  });

  it("treats a missing or old glab as not installed", async () => {
    const old = fakeGlab(`echo '{}'`, "1.129.9");
    expect(
      await login(old).readCredential("gitlab.com", "a/b", AbortSignal.timeout(5_000)),
    ).toEqual({ status: "glab-missing", version: "1.129.9" });
    expect(
      await login(join(folder, "absent")).readCredential(
        "gitlab.com",
        "a/b",
        AbortSignal.timeout(5_000),
      ),
    ).toEqual({ status: "glab-missing" });
  });

  it("does not take a glab that is slow to say its version for a missing one", async () => {
    const glab = fakeGlab(`echo '{"type":"error","code":"not_authenticated"}'`);
    writeFileSync(join(folder, "hang"), "");
    let nowMs = Date.now();
    const reader = login(glab, { deadlineMs: 1_000, now: () => nowMs });
    const read = () => reader.readCredential("gitlab.com", "a/b", AbortSignal.timeout(5_000));
    expect(await read()).toEqual({ status: "timeout" });
    // Not every read in the next seconds waits for it again.
    const before = runs();
    expect(await read()).toEqual({ status: "timeout" });
    expect(runs()).toBe(before);
    nowMs += 10_000;
    expect(await read()).toEqual({ status: "signed-out", code: "not_authenticated" });
  });

  it("takes no version run from before Check again for an answer after it", async () => {
    const reader = login(fakeGlab("exit 1"), { deadlineMs: 1_000 });
    writeFileSync(join(folder, "hang"), "");
    const before = reader.version();
    await vi.waitFor(() => expect(existsSync(join(folder, "hang"))).toBe(false));
    reader.clear();
    const installed = { status: "ok", version: "1.140.0" };
    expect(await reader.version()).toEqual(installed);
    expect(await before).toEqual({ status: "timeout" });
    expect(await reader.version()).toEqual(installed);
  });

  it("runs at most four glab processes at once", async () => {
    const glab = fakeGlab(
      `echo start >> "${folder}/live"; sleep 0.3; echo '{"type":"error","code":"not_authenticated"}'`,
    );
    const reader = login(glab);
    await reader.version();
    let peak = 0;
    const watch = setInterval(() => {
      const live = runs() - 1;
      const done = settled;
      peak = Math.max(peak, live - done);
    }, 20);
    let settled = 0;
    await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        reader
          .readCredential(`h${index}.gitlab.example`, "a/b", AbortSignal.timeout(10_000))
          .finally(() => {
            settled += 1;
          }),
      ),
    );
    clearInterval(watch);
    expect(peak).toBeLessThanOrEqual(4);
  });
});
