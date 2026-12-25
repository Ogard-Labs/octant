import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HostOAuthDescriptor } from "@octant/contracts/host-oauth";
import { GOOGLE_WORKSPACE_SERVICES } from "@octant/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { google } from "../../../../docs/design/fixtures/cloud-document-access.json";
import { driveConfirmationSession } from "./googleDriveConfirmation.test-support";
import { McpServerSignIn, type McpServerSignInOptions } from "./mcpServerSignIn";

const EXTENSION = "44000000-0000-4000-8000-000000000002";
const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

async function googleConnection(
  resource: string,
  options: {
    readonly issuer?: string;
    readonly statePath?: string;
    readonly tokenEndpoint?: string;
    readonly resourceClaim?: string;
    readonly scopes?: readonly string[];
  } = {},
) {
  const directory = await mkdtemp(join(tmpdir(), "octant-google-mcp-"));
  directories.push(directory);
  const statePath = options.statePath ?? join(directory, "sign-ins.json");
  const begun: HostOAuthDescriptor[] = [];
  const attempts = new Map<string, HostOAuthDescriptor>();
  const bindings = new Map<string, HostOAuthDescriptor>();
  const grants = new Map<string, string>();
  const oauth = {
    acknowledgeTerms: vi.fn(() => ({ kind: "recorded" })),
    begin: vi.fn(async (input: { readonly descriptor: HostOAuthDescriptor }) => {
      begun.push(input.descriptor);
      const attemptId = randomUUID();
      attempts.set(attemptId, input.descriptor);
      return {
        kind: "awaiting-consent",
        attemptId,
        flow: "authorization-code-pkce",
        authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth",
        expiresAt: "2026-11-03T13:30:00.000Z",
      };
    }),
    status: vi.fn(async ({ attemptId }: { readonly attemptId: string }): Promise<unknown> => {
      const descriptor = attempts.get(attemptId);
      if (descriptor === undefined) throw new Error("Unknown Google attempt.");
      const credentialRef = randomUUID();
      bindings.set(credentialRef, descriptor);
      grants.set(credentialRef, `fixture-token-${randomUUID()}`);
      return { kind: "signed-in", attemptId, credentialRef };
    }),
    signOut: vi.fn(async ({ credentialRef }: { readonly credentialRef: string }) => {
      return grants.delete(credentialRef) ? { kind: "signed-out" } : { kind: "unavailable" };
    }),
  };
  const fetchImpl = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (url === resource) return Response.json({ result: {} });
    if (url.startsWith(`${new URL(resource).origin}/.well-known/oauth-protected-resource`))
      return Response.json({
        resource: options.resourceClaim ?? resource,
        authorization_servers: [options.issuer ?? "https://accounts.google.com/"],
        scopes_supported:
          options.scopes ??
          GOOGLE_WORKSPACE_SERVICES.flatMap((service) => [
            ...service.scopes,
            ...service.writeScopes,
          ]).concat([
            "https://mail.google.com/",
            "https://www.googleapis.com/auth/drive",
            "https://www.googleapis.com/auth/calendar",
          ]),
      });
    if (url === "https://accounts.google.com/.well-known/openid-configuration")
      return Response.json({
        issuer: "https://accounts.google.com",
        authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
        token_endpoint: options.tokenEndpoint ?? "https://oauth2.googleapis.com/token",
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"],
      });
    return new Response(null, { status: 404 });
  });
  const access = vi.fn(async (ref: string) => {
    const accessToken = grants.get(ref);
    const descriptor = bindings.get(ref);
    return accessToken === undefined || descriptor === undefined
      ? { kind: "sign-in-again", reason: "revoked" }
      : {
          kind: "granted",
          accessToken,
          tokenType: "Bearer",
          googleMcp: {
            resource: descriptor.resource,
            clientId: descriptor.clientId,
            scope: descriptor.scopes.join(" "),
          },
        };
  });
  const make = (onAuthenticationChanged?: McpServerSignInOptions["onAuthenticationChanged"]) =>
    new McpServerSignIn({
      statePath,
      ...(onAuthenticationChanged ? { onAuthenticationChanged } : {}),
      oauth: oauth as never,
      access,
      serverUrl: async () => resource,
      fetch: fetchImpl as never,
      actorId: "66000000-0000-4000-8000-000000000001",
      pickPort: async () => 43125,
    });
  const service = make();
  return { service, make, oauth, begun, statePath, grants, access, fetchImpl, bindings };
}

async function signInGoogle(
  service: McpServerSignIn,
  component: string,
  access: "read-only" | "read-write",
) {
  const attempt = await service.begin(
    EXTENSION,
    component,
    "local-window",
    undefined,
    undefined,
    access,
  );
  if (attempt.kind !== "awaiting-consent") throw new Error("Expected a new Google consent.");
  expect(await service.poll(EXTENSION, component, attempt.attemptId, "local-window")).toMatchObject(
    {
      kind: "signed-in",
      googleAccess: access,
    },
  );
}

async function configuredGoogle(resource = google.resource, scopes?: readonly string[]) {
  const host = await googleConnection(resource, scopes === undefined ? {} : { scopes });
  await host.service.configureClient(
    {
      kind: "registered",
      resource,
      issuer: "https://accounts.google.com",
      clientId: "123-test.apps.googleusercontent.com",
      redirectPort: 43125,
    },
    "local-window",
  );
  return host;
}

describe("Google Workspace connections", () => {
  it.each(GOOGLE_WORKSPACE_SERVICES)(
    "authorizes only the selected $displayName workflow through a Desktop public client",
    async (profile) => {
      const { service, begun, fetchImpl } = await googleConnection(profile.resource);
      const prepared = await service.prepareClient(EXTENSION, "google", "local-window");
      expect(fetchImpl.mock.calls.map(([url]) => String(url))).toEqual([
        `https://${profile.mcpApi}/.well-known/oauth-protected-resource/mcp/v1`,
        "https://accounts.google.com/.well-known/openid-configuration",
      ]);
      expect(prepared).toMatchObject({
        kind: "client-setup",
        issuer: "https://accounts.google.com",
        authenticationMethods: ["none"],
        metadataClientSupported: false,
      });
      if (prepared.kind !== "client-setup") throw new Error("Google setup unavailable");
      const saved = await service.saveClient(
        EXTENSION,
        "google",
        {
          kind: "registered",
          clientId: "123-test.apps.googleusercontent.com",
          authentication: "none",
          binding: {
            resource: prepared.resource,
            issuer: prepared.issuer,
            tokenEndpoint: prepared.tokenEndpoint,
            callback: prepared.callback,
          },
        },
        "local-window",
      );
      expect(saved.kind).toBe("client-configured");
      expect(await service.begin(EXTENSION, "google", "local-window")).toMatchObject({
        kind: "awaiting-consent",
      });
      expect(begun[0]).toMatchObject({
        resource: profile.resource,
        scopes: profile.scopes,
        clientId: "123-test.apps.googleusercontent.com",
      });
      expect(begun[0]?.clientAuthentication).toBeUndefined();
    },
  );

  it.each(GOOGLE_WORKSPACE_SERVICES)(
    "requests the exact $displayName write scopes after a person's choice",
    async (profile) => {
      const { service, begun } = await googleConnection(profile.resource);
      await service.configureClient(
        {
          kind: "registered",
          resource: profile.resource,
          issuer: "https://accounts.google.com",
          clientId: "123-test.apps.googleusercontent.com",
          redirectPort: 43125,
        },
        "local-window",
      );
      expect(
        await service.begin(
          EXTENSION,
          "google",
          "local-window",
          undefined,
          undefined,
          "read-write",
        ),
      ).toMatchObject({ kind: "awaiting-consent" });
      expect(begun[0]).toMatchObject({ scopes: profile.writeScopes });
    },
  );

  it.each([
    ["docs", "documents"],
    ["sheets", "spreadsheets"],
    ["slides", "presentations"],
  ] as const)(
    "keeps %s read and write separate across restart and a refused consent",
    async (product, name) => {
      const resource = `https://${product}mcp.googleapis.com/mcp/v1`;
      const scope = `https://www.googleapis.com/auth/${name}`;
      const { service, make, begun, oauth, grants } = await configuredGoogle(resource);
      await signInGoogle(service, "reader", "read-only");
      const reopened = make();
      expect(
        await reopened.begin(
          EXTENSION,
          "reader",
          "local-window",
          undefined,
          undefined,
          "read-write",
        ),
      ).toMatchObject({ kind: "signed-in", googleAccess: "read-only" });
      expect(begun).toHaveLength(1);
      const attempt = await reopened.begin(
        EXTENSION,
        "writer",
        "local-window",
        undefined,
        undefined,
        "read-write",
      );
      if (attempt.kind !== "awaiting-consent") throw new Error("Expected separate consent.");
      oauth.status.mockImplementationOnce(async () => ({
        kind: "refused",
        reason: "denied",
        attemptId: attempt.attemptId,
      }));
      expect(
        await reopened.poll(EXTENSION, "writer", attempt.attemptId, "local-window"),
      ).toMatchObject({
        kind: "refused",
      });
      expect(grants.size).toBe(1);
      await signInGoogle(reopened, "writer", "read-write");
      expect(begun.map(({ scopes }) => scopes)).toEqual([[`${scope}.readonly`], [scope], [scope]]);
      const restarted = make();
      const launch = {
        transport: "streamable-http",
        name: product,
        url: resource,
        headers: {},
      } as const;
      const read = await restarted.attachBearer(EXTENSION, "reader", launch);
      const write = await restarted.attachBearer(EXTENSION, "writer", launch);
      const readBinding = await restarted.bindAuthentication(EXTENSION, "reader", read);
      const writeBinding = await restarted.bindAuthentication(EXTENSION, "writer", write);
      expect(readBinding?.googleReadOnly).toBe(true);
      expect(writeBinding?.googleReadOnly).toBeUndefined();
      expect(readBinding?.googleGrantCurrent?.()).toBe(true);
      expect(writeBinding?.googleGrantCurrent?.()).toBe(true);
      expect(await readBinding?.check()).toBe("unchanged");
      expect(await writeBinding?.check()).toBe("unchanged");
      const crossed = await restarted.bindAuthentication(EXTENSION, "reader", write);
      expect(await crossed?.check()).toBe("changed");
      expect(crossed?.googleGrantCurrent?.()).toBe(false);
      const bare = await restarted.bindAuthentication(EXTENSION, "reader", launch);
      expect(bare?.googleGrantCurrent?.()).toBe(false);
      for (const url of [google.resource, `${resource}#other`, `${resource}self`]) {
        const other = { ...launch, url };
        expect(await restarted.attachBearer(EXTENSION, "writer", other)).toEqual(other);
        const otherBinding = await restarted.bindAuthentication(EXTENSION, "writer", other);
        expect(otherBinding?.googleGrantCurrent?.()).toBe(false);
      }
      await restarted.signOut(EXTENSION, "writer", "local-window");
      expect(writeBinding?.googleGrantCurrent?.()).toBe(false);
      expect(readBinding?.googleGrantCurrent?.()).toBe(true);
    },
  );

  it("refuses wider consent when the resource advertises read and Picker scopes alone", async () => {
    const { service, begun } = await configuredGoogle("https://docsmcp.googleapis.com/mcp/v1", [
      "https://www.googleapis.com/auth/documents.readonly",
      "https://www.googleapis.com/auth/drive.file",
    ]);
    expect(
      await service.begin(EXTENSION, "google", "local-window", undefined, undefined, "read-write"),
    ).toMatchObject({ kind: "refused", reason: "issuer-unsupported" });
    expect(begun).toEqual([]);
  });

  it("never offers a pending write consent to a read-only sign-in", async () => {
    const { service, begun } = await configuredGoogle("https://docsmcp.googleapis.com/mcp/v1");
    const write = () =>
      service.begin(EXTENSION, "docs", "local-window", undefined, undefined, "read-write");
    const pending = await write();
    expect(pending.kind).toBe("awaiting-consent");
    expect(await service.begin(EXTENSION, "docs", "local-window")).toMatchObject({
      kind: "refused",
      reason: "invalid",
    });
    expect(await write()).toEqual(pending);
    expect(begun).toHaveLength(1);
  });

  it("refuses changed Google resources and an unexpected issuer before querying it", async () => {
    const resource = "https://docsmcp.googleapis.com/mcp/v1";
    for (const address of [`${resource}self`, `${resource}#fragment`, `${resource}?scope=drive`]) {
      const { service, fetchImpl } = await googleConnection(address);
      expect(await service.prepareClient(EXTENSION, "docs", "local-window")).toMatchObject({
        kind: "refused",
      });
      expect(fetchImpl).not.toHaveBeenCalled();
    }
    for (const options of [
      { issuer: "https://attacker.example" },
      { resourceClaim: `${resource}#other` },
    ]) {
      const { service, fetchImpl } = await googleConnection(resource, options);
      expect(await service.prepareClient(EXTENSION, "docs", "local-window")).toMatchObject({
        kind: "refused",
      });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });

  it("blocks an old generic grant with broader scopes without changing a valid sibling", async () => {
    const resource = "https://docsmcp.googleapis.com/mcp/v1";
    const { service, make, statePath, access } = await configuredGoogle(resource);
    await signInGoogle(service, "old", "read-only");
    await signInGoogle(service, "current", "read-write");
    const saved = await readFile(statePath, "utf8");
    await writeFile(statePath, saved.replace("auth/documents.readonly", "auth/drive"));
    const restarted = make();
    expect(await restarted.status(EXTENSION, "old", "local-window")).toEqual({
      kind: "sign-in-again",
      reason: "permission-mismatch",
    });
    const launch = {
      transport: "streamable-http",
      name: "docs",
      url: resource,
      headers: {},
    } as const;
    expect(await restarted.attachBearer(EXTENSION, "old", launch)).toEqual(launch);
    expect(access).not.toHaveBeenCalled();
    expect(await restarted.attachBearer(EXTENSION, "current", launch)).not.toEqual(launch);
  });

  it.each(["client", "service", "permission"] as const)(
    "refuses a broker grant for another %s",
    async (change) => {
      const resource = "https://docsmcp.googleapis.com/mcp/v1";
      const { service, make, bindings } = await configuredGoogle(resource);
      await signInGoogle(service, "docs", "read-only");
      for (const [ref, binding] of bindings) {
        bindings.set(ref, {
          ...binding,
          ...(change === "client"
            ? { clientId: "other.apps.googleusercontent.com" }
            : change === "service"
              ? { resource: "https://slidesmcp.googleapis.com/mcp/v1" }
              : { scopes: ["https://www.googleapis.com/auth/documents"] }),
        });
      }
      const restarted = make();
      const launch = {
        transport: "streamable-http",
        name: "docs",
        url: resource,
        headers: {},
      } as const;
      expect(await restarted.attachBearer(EXTENSION, "docs", launch)).toEqual(launch);
      expect(await restarted.status(EXTENSION, "docs", "local-window")).toEqual({
        kind: "sign-in-again",
        reason: "permission-mismatch",
      });
    },
  );

  it("offers a saved Google client for another service and keeps separate account consent", async () => {
    const gmail = await googleConnection("https://gmailmcp.googleapis.com/mcp/v1");
    const clientId = "123-test.apps.googleusercontent.com";
    await gmail.service.configureClient(
      {
        kind: "registered",
        resource: "https://gmailmcp.googleapis.com/mcp/v1",
        issuer: "https://accounts.google.com",
        clientId,
        redirectPort: 43125,
      },
      "local-window",
    );

    const resource = "https://drivemcp.googleapis.com/mcp/v1";
    const drive = await googleConnection(resource, { statePath: gmail.statePath });
    const setup = await drive.service.prepareClient(EXTENSION, "drive", "local-window");
    expect(setup).toMatchObject({
      kind: "client-setup",
      resource,
      suggestedGoogleClientId: clientId,
    });
    expect(setup).not.toHaveProperty("registration");
    if (setup.kind !== "client-setup") throw new Error("Drive setup unavailable");
    const saved = await drive.service.saveClient(
      EXTENSION,
      "drive",
      {
        kind: "registered",
        clientId,
        authentication: "none",
        binding: {
          resource,
          issuer: setup.issuer,
          tokenEndpoint: setup.tokenEndpoint,
          callback: setup.callback,
        },
      },
      "local-window",
    );
    expect(saved.kind).toBe("client-configured");
    expect(drive.begun).toEqual([]);
    expect(await drive.service.begin(EXTENSION, "drive", "local-window")).toMatchObject({
      kind: "awaiting-consent",
    });
    expect(drive.begun[0]).toMatchObject({
      resource,
      clientId,
      scopes: ["https://www.googleapis.com/auth/drive.readonly"],
    });
    expect(gmail.begun).toEqual([]);
  });

  it("leaves the client choice open when the host has different Google registrations", async () => {
    const gmail = await googleConnection("https://gmailmcp.googleapis.com/mcp/v1");
    for (const [resource, clientId] of [
      ["https://gmailmcp.googleapis.com/mcp/v1", "personal.apps.googleusercontent.com"],
      ["https://drivemcp.googleapis.com/mcp/v1", "work.apps.googleusercontent.com"],
    ] as const) {
      expect(
        await gmail.service.configureClient(
          {
            kind: "registered",
            resource,
            issuer: "https://accounts.google.com",
            clientId,
            redirectPort: 43125,
          },
          "local-window",
        ),
      ).toMatchObject({ kind: "configured" });
    }
    const calendar = await googleConnection("https://calendarmcp.googleapis.com/mcp/v1", {
      statePath: gmail.statePath,
    });
    const setup = await calendar.service.prepareClient(EXTENSION, "calendar", "local-window");
    expect(setup).toMatchObject({ kind: "client-setup" });
    expect(setup).not.toHaveProperty("suggestedGoogleClientId");
  });

  it("keeps application setup and an account grant after restart without persisting the bearer", async () => {
    const { service, make, statePath, oauth, grants } = await googleConnection(
      "https://gmailmcp.googleapis.com/mcp/v1",
    );
    await service.configureClient(
      {
        kind: "registered",
        resource: "https://gmailmcp.googleapis.com/mcp/v1",
        issuer: "https://accounts.google.com",
        clientId: "123-test.apps.googleusercontent.com",
        redirectPort: 43125,
      },
      "local-window",
    );
    const attempt = await service.begin(EXTENSION, "google", "local-window");
    if (attempt.kind !== "awaiting-consent") throw new Error("Expected a new Google consent.");
    expect(
      await service.poll(EXTENSION, "google", attempt.attemptId, "local-window"),
    ).toMatchObject({
      kind: "signed-in",
    });
    expect(await make().status(EXTENSION, "google", "local-window")).toMatchObject({
      kind: "signed-in",
    });
    expect(await service.begin(EXTENSION, "google", "local-window")).toMatchObject({
      kind: "signed-in",
    });
    expect(oauth.begin).toHaveBeenCalledTimes(1);
    const grant = grants.entries().next().value;
    if (grant === undefined) throw new Error("Missing Google grant.");
    const [credentialRef, accessToken] = grant;
    expect(
      await make().attachBearer(EXTENSION, "google", {
        transport: "streamable-http",
        name: "gmail",
        url: "https://gmailmcp.googleapis.com/mcp/v1",
        headers: {},
      }),
    ).toMatchObject({ headers: { Authorization: `Bearer ${accessToken}` } });
    const persisted = await readFile(statePath, "utf8");
    expect(persisted).toContain(credentialRef);
    expect(persisted).not.toContain(accessToken);
    expect(persisted).not.toContain("refresh_token");
  });

  it("keeps two Drive grants separate across restart and revokes only the selected one", async () => {
    const { service, make, oauth, grants } = await configuredGoogle();
    await signInGoogle(service, "home", "read-only");
    await signInGoogle(service, "work", "read-write");
    const [homeGrant, workGrant] = grants;
    if (!homeGrant || !workGrant) throw new Error("Expected two independent Drive grants.");

    const restarted = make();
    const launch = {
      transport: "streamable-http",
      name: "drive",
      url: google.resource,
      headers: {},
    } as const;
    const home = await restarted.attachBearer(EXTENSION, "home", launch);
    const work = await restarted.attachBearer(EXTENSION, "work", launch);
    expect(home).toMatchObject({ headers: { Authorization: `Bearer ${homeGrant[1]}` } });
    expect(work).toMatchObject({ headers: { Authorization: `Bearer ${workGrant[1]}` } });
    const read = await restarted.bindAuthentication(EXTENSION, "home", home);
    const write = await restarted.bindAuthentication(EXTENSION, "work", work);
    expect(read?.googleReadOnly).toBe(true);
    expect(write?.googleReadOnly).toBeUndefined();
    expect(await read?.check()).toBe("unchanged");
    expect(await write?.check()).toBe("unchanged");
    const crossed = await restarted.bindAuthentication(EXTENSION, "home", work);
    expect(await crossed?.check()).toBe("changed");
    for (const url of [
      "https://gmailmcp.googleapis.com/mcp/v1",
      "https://connect.composio.dev/mcp",
    ]) {
      const other = { ...launch, url };
      expect(await restarted.attachBearer(EXTENSION, "work", other)).toEqual(other);
    }

    expect(await restarted.signOut(EXTENSION, "work", "local-window")).toEqual({
      kind: "signed-out",
    });
    expect(grants).toEqual(new Map([homeGrant]));
    expect(await write?.check()).toBe("changed");
    expect(await read?.check()).toBe("unchanged");
    const reopened = make();
    expect(await reopened.attachBearer(EXTENSION, "work", launch)).toEqual(launch);
    expect(await reopened.attachBearer(EXTENSION, "home", launch)).toEqual(home);
    expect(oauth.begin).toHaveBeenCalledTimes(2);
  });

  it("refuses Google's discovery when the token endpoint or resource changes", async () => {
    for (const options of [
      { tokenEndpoint: "https://attacker.example/token" },
      { resourceClaim: "https://drivemcp.googleapis.com/mcp/v1" },
    ]) {
      const { service, begun } = await googleConnection(
        "https://gmailmcp.googleapis.com/mcp/v1",
        options,
      );
      expect(await service.prepareClient(EXTENSION, "google", "local-window")).toMatchObject({
        kind: "refused",
        reason: "issuer-unsupported",
      });
      expect(begun).toEqual([]);
    }
  });

  it("does not allow a paired device to set up or begin Google consent", async () => {
    const { service, begun } = await googleConnection("https://gmailmcp.googleapis.com/mcp/v1");
    expect(await service.prepareClient(EXTENSION, "google", "remote-device")).toMatchObject({
      kind: "refused",
      reason: "local-host-required",
    });
    expect(await service.begin(EXTENSION, "google", "remote-device")).toMatchObject({
      kind: "refused",
      reason: "local-host-required",
    });
    expect(begun).toEqual([]);
  });
});

async function drive(mode: "work" | "code" = "work") {
  const { service, make, grants, access, oauth } = await configuredGoogle();
  await signInGoogle(service, "mcp-drive", "read-write");
  const session = await driveConfirmationSession(EXTENSION, mode, make);
  return { ...session, grants, access, oauth };
}

describe("Google Drive tool confirmation", () => {
  const [, , , call, continuation, cancel] = google.posts;
  const requests = [call, continuation].map((step) => ({
    jsonrpc: "2.0",
    id: step?.id,
    method: step?.method,
    params: { ...step?.params, _meta: google.metadata },
  }));

  it.each(["work", "code"] as const)(
    "continues exactly the listed edit once in %s",
    async (mode) => {
      const host = await drive(mode);
      const { card, answer, outcome } = await host.start();
      expect(card).toMatchObject({
        mcpToolName: "fixture_edit",
        rememberable: false,
        googleApproval: {
          title: "Edit doc-A",
          message: "Apply the example edit?",
          choices: [
            { choice: "ALLOW_ONCE", label: "Allow once" },
            { choice: "DENY_ONCE", label: "Deny once" },
          ],
        },
      });
      expect(JSON.stringify(card)).not.toMatch(/fixture-state|fixture-token-/);
      expect(host.posts.slice(3)).toEqual([requests[0]]);
      expect(answer("approved")).toBe(true);
      expect(answer("approved")).toBe(false);
      const result = await outcome;
      expect(result.isError).not.toBe(true);
      expect(result.result).toContain("Drive answered");
      expect(host.posts.slice(3)).toEqual(requests);
      expect(host.pending()).toEqual([]);
      expect(host.ingest).toHaveBeenCalledOnce();
      expect(JSON.stringify([result, host.ingest.mock.calls])).not.toMatch(
        /fixture-state|fixture-token-/,
      );
      expect(host.oauth.begin).toHaveBeenCalledOnce();
    },
  );

  it("sends only the vendor denial and discards any success response", async () => {
    const host = await drive();
    const { answer, outcome } = await host.start();
    expect(answer("denied")).toBe(true);
    expect(await outcome).toMatchObject({
      isError: true,
      result: { error: expect.stringMatching(/declined/) },
    });
    expect(host.posts.slice(3)).toEqual([
      requests[0],
      {
        ...requests[1],
        params: {
          ...requests[1]?.params,
          inputResponses: {
            approval_choice: { action: "accept", content: { approval_choice: "DENY_ONCE" } },
          },
        },
      },
    ]);
    expect(host.ingest).not.toHaveBeenCalled();
  });

  it("refuses a write-capable grant in Plan before asking Google", async () => {
    const host = await drive();
    expect(await host.invoke(true)).toMatchObject({
      isError: true,
      result: { error: expect.stringMatching(/Plan/) },
    });
    expect(host.posts.slice(3)).toEqual([]);
    expect(host.pending()).toEqual([]);
  });

  it.each(["cancel", "sign out"] as const)(
    "withdraws the card on %s and refuses a late answer",
    async (action) => {
      const host = await drive();
      const { answer, outcome } = await host.start();
      if (action === "cancel") host.stop.abort();
      else
        expect(await host.signIn.signOut(EXTENSION, "mcp-drive", "local-window")).toEqual({
          kind: "signed-out",
        });
      expect(host.pending()).toEqual([]);
      expect(answer("approved")).toBe(false);
      expect(await outcome).toMatchObject({ isError: true });
      expect(host.posts.slice(3)).toEqual([requests[0]]);
    },
  );

  it.each(["revoked", "replaced"] as const)(
    "rechecks a grant that became %s while the card waited",
    async (condition) => {
      const host = await drive();
      const { answer, outcome } = await host.start();
      if (condition === "revoked") host.grants.clear();
      if (condition === "replaced") {
        for (const ref of host.grants.keys()) host.grants.set(ref, "replacement-fixture");
      }
      expect(answer("approved")).toBe(true);
      expect(await outcome).toMatchObject({
        isError: true,
        result: { error: expect.stringMatching(/not continued/) },
      });
      expect(host.posts.slice(3)).toEqual([requests[0]]);
      expect(host.ingest).not.toHaveBeenCalled();
      if (condition === "revoked") {
        expect(await host.signIn.status(EXTENSION, "mcp-drive", "local-window")).toEqual({
          kind: "sign-in-again",
          reason: "revoked",
        });
      }
    },
  );

  it("requires a fresh decision after the broker recovers and uses only the new state", async () => {
    const host = await drive();
    const first = await host.start();
    host.access.mockRejectedValueOnce(new Error("Broker offline"));
    expect(first.answer("approved")).toBe(true);
    expect(await first.outcome).toMatchObject({
      isError: true,
      result: { error: expect.stringMatching(/not continued/) },
    });
    expect(host.posts.slice(3)).toEqual([requests[0]]);

    host.prompt.mockReturnValueOnce({ ...call?.result, requestState: "new-fixture-state" });
    const next = await host.start();
    expect(first.answer("approved")).toBe(false);
    expect(host.continuation).not.toHaveBeenCalled();
    expect(next.answer("approved")).toBe(true);
    expect((await next.outcome).isError).not.toBe(true);
    expect(host.posts.slice(4)).toEqual([
      { ...requests[0], id: 5 },
      {
        ...requests[1],
        id: 6,
        params: { ...requests[1]?.params, requestState: "new-fixture-state" },
      },
    ]);
    expect(host.oauth.begin).toHaveBeenCalledOnce();
  });

  it("refuses a form without state before offering the action", async () => {
    const host = await drive();
    host.prompt.mockReturnValueOnce({ ...call?.result, requestState: "" });
    expect(await host.invoke()).toMatchObject({
      isError: true,
      result: { error: expect.stringMatching(/cannot complete/) },
    });
    expect(host.pending()).toEqual([]);
    expect(host.posts.slice(3)).toEqual([requests[0]]);
  });

  it("stops when the continuation asks for another confirmation", async () => {
    const host = await drive();
    host.continuation.mockImplementationOnce(async (id) =>
      Response.json({ jsonrpc: "2.0", id, result: call?.result }),
    );
    const { answer, outcome } = await host.start();
    expect(answer("approved")).toBe(true);
    expect(await outcome).toMatchObject({
      isError: true,
      result: { error: expect.stringMatching(/did not accept/) },
    });
    expect(host.pending()).toEqual([]);
    expect(host.posts.slice(3)).toEqual(requests);
    expect(host.ingest).not.toHaveBeenCalled();
  });

  it("cancels only the in-flight continuation and never retries the interrupted edit", async () => {
    const host = await drive();
    host.continuation.mockImplementationOnce(async () => {
      host.stop.abort();
      throw new DOMException("Interrupted", "AbortError");
    });
    const { answer, outcome } = await host.start();
    expect(answer("approved")).toBe(true);
    expect(await outcome).toMatchObject({ isError: true });
    expect(host.posts.slice(3)).toEqual([
      ...requests,
      {
        jsonrpc: "2.0",
        method: cancel?.method,
        params: { ...cancel?.params, _meta: google.metadata },
      },
    ]);
    expect(host.ingest).not.toHaveBeenCalled();
    await host.reconcile();
    expect(host.continuation).toHaveBeenCalledOnce();
    expect(host.prompt).toHaveBeenCalledOnce();
  });

  it("drops a late reply after sign-out without returning its content", async () => {
    const host = await drive();
    host.continuation.mockImplementationOnce(async (id) => {
      await host.signIn.signOut(EXTENSION, "mcp-drive", "local-window");
      return Response.json({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: "late receipt" }] },
      });
    });
    const { answer, outcome } = await host.start();
    expect(answer("approved")).toBe(true);
    expect(await outcome).toMatchObject({
      isError: true,
      result: { error: expect.stringMatching(/uncertain/) },
    });
    expect(host.posts.slice(3)).toEqual(requests);
    expect(host.ingest).not.toHaveBeenCalled();
    expect(host.manager.toolDefinitions()).toEqual([]);
  });

  it("recovers discovery after a lost reply without repeating a possibly completed edit", async () => {
    const host = await drive();
    host.continuation.mockRejectedValueOnce(new TypeError("Response lost after dispatch"));
    const { answer, outcome } = await host.start();
    expect(answer("approved")).toBe(true);
    expect(await outcome).toMatchObject({
      isError: true,
      result: { error: expect.stringMatching(/uncertain/) },
    });
    expect(host.manager.toolDefinitions()).toEqual([]);
    expect(await host.invoke()).toMatchObject({ isError: true });
    expect(host.posts.slice(3)).toEqual(requests);
    await host.reconcile();
    expect(host.manager.toolDefinitions()).toHaveLength(1);
    expect(host.posts.slice(5).map(({ method }) => method)).toEqual([
      "server/discover",
      "tools/list",
      "tools/list",
    ]);
    expect(host.pending()).toEqual([]);
    expect(host.ingest).not.toHaveBeenCalled();
    expect(host.oauth.begin).toHaveBeenCalledOnce();
  });
});
