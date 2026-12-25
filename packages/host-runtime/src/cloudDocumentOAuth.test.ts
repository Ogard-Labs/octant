import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CredentialStoreFailure, type CredentialStore } from "./credentialStore";
import { createCloudDocumentOAuth } from "./cloudDocumentOAuth";
import type { CloudDocumentConnect } from "./cloudDocumentOAuthTypes";

const picker: CloudDocumentConnect = {
  route: "personal",
  clientId: "123-app.apps.googleusercontent.com",
  windowId: "desktop-a",
  service: "drive",
  picker: true,
  permission: "read-write",
  offline: true,
};
const files: CloudDocumentConnect = {
  route: "microsoft",
  clientId: randomUUID(),
  windowId: "desktop-b",
  tenant: randomUUID(),
  service: "onedrive",
  picker: false,
  permission: "read-only",
  offline: true,
};
const mail: CloudDocumentConnect = {
  ...files,
  clientId: randomUUID(),
  service: "outlook",
  tenant: "consumers",
};
const consumerId = "9188040d-6c67-4c5b-b112-36a304b66dad";
const driveDiscovery =
  "https://www.googleapis.com/discovery/v1/apis/drive/v3/rest?fields=id,rootUrl,servicePath,auth(oauth2(scopes))";
const driveFile = "https://www.googleapis.com/auth/drive.file";
const driveRead = "https://www.googleapis.com/auth/drive.readonly";
const google = "https://accounts.google.com";
const microsoft = "https://login.microsoftonline.com";
const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

function fixture() {
  const data = new Map<string, string>();
  const store: CredentialStore = {
    set: async (id, value) => void data.set(id, value),
    has: async (id) => data.has(id),
    resolve: async (id) => {
      const value = data.get(id);
      if (value === undefined) throw new CredentialStoreFailure("missing");
      return value;
    },
    delete: async (id) => void data.delete(id),
  };
  let now = Date.now();
  const installationId = randomUUID();
  let signIn: URL;
  const answer = {
    account: "permission-user",
    scopes: undefined as string | undefined,
    tokenResource: undefined as string | undefined,
    claims: {} as Record<string, unknown>,
    driveMetadata: {
      id: "drive:v3",
      rootUrl: "https://www.googleapis.com/",
      servicePath: "drive/v3/",
      auth: { oauth2: { scopes: { [driveFile]: {}, [driveRead]: {} } } },
    },
    issuerMetadata: {
      issuer: google,
      authorization_endpoint: google + "/o/oauth2/v2/auth",
      token_endpoint: "https://oauth2.googleapis.com/token",
      code_challenge_methods_supported: ["S256"],
    },
    redirect: "",
    revoke: false,
    tamper: false,
    skipScope: false,
    noIdentity: false,
    block: undefined as Promise<void> | undefined,
    unavailable: false,
  };
  const exchanges: Array<URLSearchParams> = [];
  const requests = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    expect(init?.redirect).toBe("error");
    if (answer.redirect && url.includes(answer.redirect))
      return Response.redirect("https://other.invalid/");
    if (url === driveDiscovery) return Response.json(answer.driveMetadata);
    if (url === google + "/.well-known/openid-configuration")
      return Response.json(answer.issuerMetadata);
    if (url === "https://www.googleapis.com/drive/v3/about?fields=user(permissionId)") {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer synthetic-access");
      return Response.json({
        user: { permissionId: answer.account, emailAddress: "unverified@example.invalid" },
      });
    }
    if (url.endsWith("/discovery/v2.0/keys")) {
      return Response.json({
        keys: [{ kid: "signing-key", use: "sig", ...keys.publicKey.export({ format: "jwk" }) }],
      });
    }
    const isGoogle = url === "https://oauth2.googleapis.com/token";
    if (!isGoogle && !url.endsWith("/oauth2/v2.0/token"))
      throw new Error("Unexpected issuer request");
    const params = new URLSearchParams(String(init?.body));
    exchanges.push(params);
    await answer.block;
    if (answer.revoke)
      return Response.json(
        { error: "invalid_grant", error_description: "synthetic-refresh" },
        { status: 400 },
      );
    if (answer.unavailable) return new Response(null, { status: 503 });
    const tenant = signIn.pathname.split("/")[1];
    const tid = tenant === "consumers" ? consumerId : tenant;
    const seconds = Math.floor(now / 1000);
    const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: "signing-key" })).toString(
      "base64url",
    );
    const payload = Buffer.from(
      JSON.stringify({
        iss: microsoft + "/" + tid + "/v2.0",
        aud: params.get("client_id"),
        sub: "verified-sub",
        tid,
        iat: seconds,
        nbf: seconds,
        exp: seconds + 3600,
        ver: "2.0",
        ...(params.has("code") ? { nonce: signIn.searchParams.get("nonce") } : {}),
        ...answer.claims,
      }),
    ).toString("base64url");
    const signed = header + "." + payload;
    const signature = sign("RSA-SHA256", Buffer.from(signed), keys.privateKey).toString(
      "base64url",
    );
    return Response.json({
      access_token: "synthetic-access",
      refresh_token: "synthetic-refresh-" + exchanges.length,
      expires_in: 300,
      token_type: "Bearer",
      resource: answer.tokenResource,
      ...(answer.skipScope ? {} : { scope: answer.scopes ?? signIn.searchParams.get("scope") }),
      ...(isGoogle || answer.noIdentity
        ? {}
        : { id_token: signed + "." + (answer.tamper ? "invalid" : signature) }),
    });
  });
  function make(id = installationId) {
    const runtime = createCloudDocumentOAuth({
      store,
      installationId: id,
      fetch: requests,
      now: () => now,
    });
    cleanup.push(runtime.close);
    return runtime;
  }
  const runtime = make();
  async function begin(input = picker) {
    const start = await runtime.start(input);
    if (!start) throw new Error("Unable to start");
    signIn = new URL(start.authorizationUrl);
    const callback = new URL(signIn.searchParams.get("redirect_uri") ?? "");
    callback.searchParams.set("state", signIn.searchParams.get("state") ?? "");
    callback.searchParams.set("code", "synthetic-code");
    if (input.picker) callback.searchParams.set("picked_file_ids", "file1,file2");
    const status = async () => {
      const result = await runtime.status(start.attemptId, input.windowId);
      if (result.status === "connected") {
        const { connectionId, generation } = result.grant;
        expect(
          await runtime.receipt(start.attemptId, input.windowId, connectionId, generation),
        ).toBe(true);
      }
      return result;
    };
    return { ...start, signIn, callback, status };
  }
  async function connect(input = picker) {
    const attempt = await begin(input);
    await fetch(attempt.callback);
    const state = await attempt.status();
    if (state.status !== "connected") throw new Error("Not connected");
    return {
      ...state,
      access: () => runtime.access(state.grant.connectionId, state.grant.generation),
    };
  }
  return {
    data,
    store,
    requests,
    exchanges,
    answer,
    make,
    runtime,
    begin,
    connect,
    expire: () => {
      now += 360_000;
    },
  };
}

describe("desktop document grants", () => {
  it("keeps status replayable for the initiating window until its exact receipt, with no unclaimed grant on disk", async () => {
    const f = fixture();
    const { attemptId, callback } = await f.begin();
    await fetch(callback);
    const status = () => f.runtime.status(attemptId, picker.windowId);
    const first = await status();
    if (first.status !== "connected") throw new Error("No grant");
    const { connectionId, generation } = first.grant;
    expect(await status()).toEqual(first);
    expect(await f.runtime.status(attemptId, "another-window")).toEqual({ status: "refused" });
    expect(await f.runtime.receipt(attemptId, "another-window", connectionId, generation)).toBe(
      false,
    );
    expect(await f.runtime.receipt(attemptId, picker.windowId, randomUUID(), generation)).toBe(
      false,
    );
    expect(await f.runtime.receipt(attemptId, picker.windowId, connectionId, generation + 1)).toBe(
      false,
    );
    expect(await f.runtime.list()).toEqual([]);
    expect(await f.runtime.access(connectionId, generation)).toBeUndefined();
    expect(f.data.size).toBe(0);
    const receipt = () => f.runtime.receipt(attemptId, picker.windowId, connectionId, generation);
    const save = vi.spyOn(f.store, "set");
    expect(await Promise.all([receipt(), receipt()])).toEqual([true, true]);
    expect(await status()).toEqual({ status: "refused" });
    expect(await receipt()).toBe(true);
    expect(save.mock.calls.filter(([id]) => id === connectionId)).toHaveLength(1);
    expect(f.exchanges).toHaveLength(1);
    await f.runtime.close();
    expect(await f.make().list()).toEqual([first.grant]);
  });
  it("does not publish a receipt when the initiating window cancels during credential storage", async () => {
    const f = fixture();
    const previous = await f.connect();
    const { attemptId, callback } = await f.begin();
    await fetch(callback);
    const answer = await f.runtime.status(attemptId, picker.windowId);
    if (answer.status !== "connected") throw new Error("No grant");
    const { connectionId, generation } = answer.grant;
    const saving = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const write = f.store.set;
    vi.spyOn(f.store, "set").mockImplementation(async (id, value) => {
      if (id === connectionId) {
        saving.resolve();
        await release.promise;
      }
      await write(id, value);
    });
    const confirming = f.runtime.receipt(attemptId, picker.windowId, connectionId, generation);
    await saving.promise;
    const cancelling = f.runtime.cancel(attemptId, picker.windowId);
    release.resolve();
    await cancelling;
    expect(await confirming).toBe(false);
    expect(f.data.has(connectionId)).toBe(false);
    expect(await f.make().list()).toEqual([previous.grant]);
  });
  it.each(["cancel", "expire", "close", "disconnect"])(
    "drops an unclaimed replacement on %s and preserves the previous connection",
    async (reason) => {
      const f = fixture();
      const previous = await f.connect();
      const { attemptId, callback } = await f.begin();
      await fetch(callback);
      const answer = await f.runtime.status(attemptId, picker.windowId);
      if (answer.status !== "connected") throw new Error("No grant");
      const { connectionId, generation } = answer.grant;
      if (reason === "cancel") await f.runtime.cancel(attemptId, picker.windowId);
      if (reason === "expire") f.expire();
      if (reason === "close") await f.runtime.close();
      if (reason === "disconnect") await f.runtime.disconnect(connectionId);
      expect(await f.runtime.receipt(attemptId, picker.windowId, connectionId, generation)).toBe(
        false,
      );
      expect(f.data.has(connectionId)).toBe(false);
      expect(await f.make().list()).toEqual([previous.grant]);
    },
  );

  it("uses only drive.file for Picker and binds the grant to verified Drive identity and PKCE", async () => {
    const f = fixture();
    const { attemptId, signIn, callback, status } = await f.begin();
    expect(signIn.origin).toBe(google);
    expect(signIn.searchParams.has("resource")).toBe(false);
    expect(f.requests.mock.calls.map(([url]) => url)).toEqual([
      driveDiscovery,
      google + "/.well-known/openid-configuration",
    ]);
    expect(Object.fromEntries(signIn.searchParams)).toMatchObject({
      scope: driveFile,
      prompt: "consent",
      trigger_onepick: "true",
      include_granted_scopes: "false",
      code_challenge_method: "S256",
      access_type: "offline",
    });
    expect(callback.hostname).toBe("127.0.0.1");
    expect((await f.runtime.status(attemptId, "desktop-b")).status).toBe("refused");
    await f.runtime.cancel(attemptId, "desktop-b");
    expect((await status()).status).toBe("pending");
    await fetch(callback);
    const state = await status();
    expect(state).toMatchObject({
      status: "connected",
      candidates: ["file1", "file2"],
      grant: { account: "permission-user", scopes: [driveFile] },
    });
    expect(JSON.stringify(state)).not.toContain("synthetic");
    const params = f.exchanges[0];
    expect(params?.has("client_secret")).toBe(false);
    expect(params?.has("resource")).toBe(false);
    expect(params?.get("redirect_uri")).toBe(signIn.searchParams.get("redirect_uri"));
    expect(
      createHash("sha256")
        .update(params?.get("code_verifier") ?? "")
        .digest("base64url"),
    ).toBe(signIn.searchParams.get("code_challenge"));
    expect(JSON.stringify([...f.data.values()])).not.toMatch(/synthetic-code|synthetic-access/);
    expect((await f.make().list())?.[0]?.candidates).toEqual(["file1", "file2"]);
    await fetch(callback).catch(() => undefined);
    expect(f.exchanges).toHaveLength(1);
  });

  it.each([
    "state",
    "iss",
    "code",
    "resource",
    "redirect_uri",
    "client_id",
    "picked_file_ids",
    "scope",
  ])("refuses a conflicting callback %s before token exchange", async (field) => {
    const f = fixture();
    const attempt = await f.begin();
    attempt.callback.searchParams.append(field, "wrong");
    await fetch(attempt.callback);
    expect((await attempt.status()).status).not.toBe("connected");
    expect(f.exchanges).toHaveLength(0);
  });
  it("checks exact callback path, denial, timeout and cancellation without taking an existing grant down", async () => {
    const f = fixture();
    const first = await f.connect();
    const attempt = await f.begin();
    const wrong = new URL(attempt.callback);
    wrong.pathname += "/wrong";
    expect((await fetch(wrong)).ok).toBe(false);
    attempt.callback.searchParams.delete("code");
    attempt.callback.searchParams.set("error", "access_denied");
    await fetch(attempt.callback);
    expect((await attempt.status()).status).toBe("refused");
    const pending = await f.begin(files);
    await f.runtime.cancel(pending.attemptId, files.windowId);
    await fetch(pending.callback).catch(() => undefined);
    expect((await pending.status()).status).toBe("cancelled");
    const stale = await f.begin();
    f.expire();
    await fetch(stale.callback).catch(() => undefined);
    expect((await stale.status()).status).toBe("refused");
    expect(f.exchanges).toHaveLength(1);
    expect(await first.access()).toMatchObject(first.grant);
  });
  it("does not accept a Picker cancellation without a selection, an altered Host, or consent for an editor without account proof", async () => {
    const f = fixture();
    const attempt = await f.begin();
    const other = new URL(attempt.callback);
    other.hostname = "localhost";
    expect((await fetch(other)).ok).toBe(false);
    attempt.callback.searchParams.delete("picked_file_ids");
    await fetch(attempt.callback);
    expect((await attempt.status()).status).toBe("refused");
    expect(f.exchanges).toHaveLength(0);
    for (const service of ["docs", "slides", "sheets"] as const) {
      expect(await f.runtime.start({ ...picker, service, picker: false })).toBeUndefined();
    }
  });
  it("keeps the broad Drive profiles separate from Picker and retires only the grant with extra refresh scope", async () => {
    const f = fixture();
    const writer = await f.connect({ ...picker, picker: false });
    const reader = await f.connect({ ...picker, picker: false, permission: "read-only" });
    expect(writer.grant.scopes).toEqual([driveRead, driveFile]);
    expect(reader.grant.scopes).toEqual([driveRead]);
    expect(reader.grant.candidates).toBeUndefined();
    f.expire();
    f.answer.scopes = driveRead + " " + driveFile;
    expect(await reader.access()).toBeUndefined();
    expect(await writer.access()).toMatchObject(writer.grant);
    expect(await f.runtime.list()).toEqual([writer.grant]);
  });
  it("refuses missing and excess initial scopes, unverified identity and redirects", async () => {
    for (const answer of [
      { skipScope: true },
      { scopes: driveFile + " " + driveRead },
      { tokenResource: "https://drivemcp.googleapis.com/mcp/v1" },
      { account: "" },
      { redirect: "/token" },
      { redirect: "/about" },
    ]) {
      const f = fixture();
      Object.assign(f.answer, answer);
      const attempt = await f.begin();
      await fetch(attempt.callback);
      expect((await attempt.status()).status).toBe("refused");
      expect(f.data.size).toBe(0);
    }
  });
  it("requires the exact Drive REST service, selected scopes, Google issuer and PKCE metadata before consent", async () => {
    for (const override of [
      { drive: { id: "drive:v2" } },
      { drive: { rootUrl: "https://drivemcp.googleapis.com/" } },
      { drive: { servicePath: "mcp/v1" } },
      { drive: { auth: { oauth2: { scopes: { [driveRead]: {} } } } } },
      { issuer: { issuer: google + "/" } },
      { issuer: { authorization_endpoint: "https://other.invalid/auth" } },
      { issuer: { token_endpoint: "https://other.invalid/token" } },
      { issuer: { code_challenge_methods_supported: ["plain"] } },
      { redirect: "/discovery/" },
      { redirect: "well-known" },
    ]) {
      const f = fixture();
      Object.assign(f.answer.driveMetadata, override.drive);
      Object.assign(f.answer.issuerMetadata, override.issuer);
      f.answer.redirect = override.redirect ?? "";
      expect(await f.runtime.start(picker)).toBeUndefined();
      expect(f.exchanges).toHaveLength(0);
    }
  });
  it("keeps ordinary Drive grants on REST and requires every requested scope in discovery", async () => {
    const f = fixture();
    const input = { ...picker, picker: false };
    const { signIn } = await f.begin(input);
    expect(signIn.searchParams.has("resource")).toBe(false);
    expect(signIn.searchParams.has("trigger_onepick")).toBe(false);
    expect(signIn.searchParams.get("scope")).toBe(driveRead + " " + driveFile);
    Reflect.deleteProperty(f.answer.driveMetadata.auth.oauth2.scopes, driveRead);
    expect(await f.runtime.start(input)).toBeUndefined();
    expect(await f.runtime.start({ ...input, permission: "read-only" })).toBeUndefined();
  });
  it("reopens only in the same installation, serializes renewal, rotates refresh and retains omitted Google scope", async () => {
    const f = fixture();
    const { grant } = await f.connect();
    await f.runtime.close();
    expect(await f.make(randomUUID()).list()).toEqual([]);
    const reopened = f.make();
    expect(await reopened.list()).toEqual([grant]);
    f.answer.skipScope = true;
    const access = () => reopened.access(grant.connectionId, grant.generation);
    expect(await reopened.access(grant.connectionId, grant.generation + 1)).toBeUndefined();
    expect(await Promise.all([access(), access()])).toEqual(
      Array(2).fill({ ...grant, accessToken: "synthetic-access" }),
    );
    expect(f.exchanges).toHaveLength(2);
    expect(f.exchanges[1]?.get("refresh_token")).toBe("synthetic-refresh-1");
    expect(f.exchanges[1]?.has("resource")).toBe(false);
    f.expire();
    f.answer.account = "other";
    expect(await access()).toBeUndefined();
    expect(f.exchanges[2]?.get("refresh_token")).toBe("synthetic-refresh-2");
    expect(await reopened.list()).toEqual([]);
  });
  it("withdraws an in-flight grant locally before a refresh can republish it", async () => {
    const f = fixture();
    const { grant, access } = await f.connect();
    f.expire();
    const blocked = Promise.withResolvers<void>();
    f.answer.block = blocked.promise;
    const pending = access();
    await vi.waitFor(() => expect(f.exchanges).toHaveLength(2));
    const forgotten = f.runtime.disconnect(grant.connectionId);
    blocked.resolve();
    expect(await pending).toBeUndefined();
    expect(await forgotten).toBe(true);
    expect(await f.make().list()).toEqual([]);
  });
  it("discards exchange results after cancellation, including if the network ignores the abort", async () => {
    const f = fixture();
    const attempt = await f.begin();
    const blocked = Promise.withResolvers<void>();
    f.answer.block = blocked.promise;
    const pending = fetch(attempt.callback).catch(() => undefined);
    await vi.waitFor(() => expect(f.exchanges).toHaveLength(1));
    const cancel = f.runtime.cancel(attempt.attemptId, picker.windowId);
    blocked.resolve();
    await Promise.all([pending, cancel]);
    expect((await attempt.status()).status).toBe("cancelled");
    expect(await f.runtime.list()).toEqual([]);
  });
});

describe("delegated Microsoft documents", () => {
  it("requires distinct Microsoft registrations before consent, including pending, temporary and reopened grants", async () => {
    const f = fixture();
    const conflicting = { ...mail, clientId: files.clientId.toUpperCase() };
    const [first, second] = await Promise.all([
      f.runtime.start(files),
      f.runtime.start(conflicting),
    ]);
    expect(second).toBeUndefined();
    if (!first) throw new Error("Files consent unavailable");
    await f.runtime.cancel(first.attemptId, files.windowId);
    const temporary = await f.connect({ ...conflicting, offline: false });
    expect(await f.runtime.start(files)).toBeUndefined();
    expect(await temporary.access()).toMatchObject(temporary.grant);
    await f.runtime.disconnect(temporary.grant.connectionId);
    const saved = await f.connect(files);
    expect(await f.make().start(conflicting)).toBeUndefined();
    expect(await saved.access()).toMatchObject(saved.grant);
    expect(await f.runtime.start({ ...files, permission: "read-write" })).toBeDefined();
    expect(f.exchanges).toHaveLength(2);
  });
  it("does not offer Microsoft consent when existing registrations cannot be checked", async () => {
    const f = fixture();
    vi.spyOn(f.store, "resolve").mockRejectedValue(new CredentialStoreFailure("unavailable"));
    expect(await f.runtime.start(files)).toBeUndefined();
    expect(f.requests).not.toHaveBeenCalled();
  });
  it.each([
    [files, "Files.Read"],
    [{ ...files, permission: "read-write" as const }, "Files.ReadWrite"],
    [mail, "Mail.Read"],
  ] as const)(
    "verifies the issuer and exact delegated permission for %s",
    async (input, permission) => {
      const f = fixture();
      const attempt = await f.begin(input);
      expect(attempt.signIn.origin).toBe(microsoft);
      expect(attempt.signIn.pathname).toBe("/" + input.tenant + "/oauth2/v2.0/authorize");
      expect(attempt.signIn.searchParams.get("scope")).toBe("openid offline_access " + permission);
      expect(attempt.callback.hostname).toBe("localhost");
      f.answer.scopes = "https://graph.microsoft.com/" + permission;
      await fetch(attempt.callback);
      const state = await attempt.status();
      expect(state).toMatchObject({
        status: "connected",
        grant: {
          account: "verified-sub",
          tenant: input === mail ? consumerId : files.tenant,
          service: input.service,
        },
      });
      expect(f.requests.mock.calls.map(([url]) => new URL(String(url)).origin)).toEqual([
        microsoft,
        microsoft,
      ]);
    },
  );
  it("reopens the same delegated tenant and subject without adding a profile scope or reusing a Mail refresh", async () => {
    const f = fixture();
    const first = await f.connect(mail);
    const second = await f.connect(files);
    await f.runtime.close();
    const reopened = f.make();
    expect(await reopened.access(second.grant.connectionId, second.grant.generation)).toMatchObject(
      second.grant,
    );
    expect(f.exchanges.at(-1)?.get("refresh_token")).toBe("synthetic-refresh-2");
    expect(f.exchanges.at(-1)?.get("scope")).toBe("openid offline_access Files.Read");
    expect(await reopened.disconnect(first.grant.connectionId)).toBe(true);
    expect(await reopened.list()).toEqual([second.grant]);
  });
  it("keeps Mail session-only when refresh was declined, and leaves Files usable after a Mail denial", async () => {
    const f = fixture();
    const first = await f.connect(files);
    const attempt = await f.begin({ ...mail, offline: false });
    expect(attempt.signIn.searchParams.get("scope")).toBe("openid Mail.Read");
    await fetch(attempt.callback);
    const state = await attempt.status();
    expect(state.status).toBe("connected");
    expect(await f.make().list()).toEqual([first.grant]);
    f.answer.scopes = "Files.Read Mail.Read";
    await expect(f.connect(mail)).rejects.toThrow("Not connected");
    expect(await first.access()).toMatchObject(first.grant);
  });
  it.each([
    { aud: randomUUID() },
    { iss: microsoft + "/common/v2.0" },
    { tid: consumerId },
    { nonce: "wrong" },
    { exp: 1 },
    { nbf: 9999999999 },
    { iat: 9999999999 },
    { sub: "" },
  ])("rejects incorrect signed claims %s", async (claims) => {
    const f = fixture();
    f.answer.claims = claims;
    await expect(f.connect(files)).rejects.toThrow("Not connected");
    expect(f.data.size).toBe(0);
  });
  it.each([
    { tamper: true },
    { redirect: "/keys" },
    { noIdentity: true },
    { skipScope: true },
    { scopes: "Files.ReadWrite" },
    { scopes: "Mail.Read" },
  ])("refuses invalid issuance %s", async (answer) => {
    const f = fixture();
    Object.assign(f.answer, answer);
    await expect(f.connect(files)).rejects.toThrow("Not connected");
  });
  it.each([
    { claims: { sub: "other" } },
    { claims: { nonce: "changed" } },
    { scopes: "Files.Read Mail.Read" },
    { skipScope: true },
    { revoke: true },
  ])("retires a changed binding or revoked refresh %s", async (answer) => {
    const f = fixture();
    const first = await f.connect(files);
    f.expire();
    f.answer.unavailable = true;
    expect(await first.access()).toBeUndefined();
    expect(await f.runtime.list()).toEqual([first.grant]);
    f.answer.unavailable = false;
    Object.assign(f.answer, answer);
    expect(await first.access()).toBeUndefined();
    expect(await f.runtime.list()).toEqual([]);
  });
  it("refuses unreviewed authorities, application permissions and mismatched services before dispatch", async () => {
    const f = fixture();
    for (const input of [
      { ...files, tenant: "common" },
      { ...files, tenant: "organizations" },
      { ...files, tenant: "other.invalid" },
      { ...files, picker: true },
      { ...mail, permission: "read-write" as const },
      { ...picker, permission: "read-only" as const },
      { ...picker, service: "outlook" as const },
      { ...files, scopes: [".default"] },
    ]) {
      expect(await f.runtime.start(input)).toBeUndefined();
    }
    expect(f.requests).not.toHaveBeenCalled();
  });
});
