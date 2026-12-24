import { describe, expect, it } from "vitest";
import { connectorCatalog, featuredConnectors, searchConnectorCatalog } from "./connectorCatalog";
import { GOOGLE_WORKSPACE_SERVICES } from "./googleWorkspaceConnectors";

describe("the connectors catalog", () => {
  it("pins Jottacloud to one exact package, reaching only its own hosts, read-only, asking before delete and share", () => {
    const entry = connectorCatalog().find((candidate) => candidate.id === "jottacloud");
    expect(entry?.egress).toEqual(["*.jottacloud.com"]);
    expect(entry?.auth).toMatchObject({
      kind: "command",
      package: {
        name: "@henrikogard/jottacloud-mcp",
        version: "0.1.1",
        integrity: expect.stringMatching(/^sha512-[A-Za-z0-9+/]{86}==$/),
        entry: "dist/stdio.bundle.mjs",
      },
      env: [{ name: "JOTTACLOUD_READ_ONLY", value: "1" }],
      askEveryCall: ["delete_file", "create_share_link"],
    });
    // A hosted entry never carries a network path of its own.
    expect(
      connectorCatalog()
        .filter((candidate) => candidate.egress !== undefined)
        .map((e) => e.id),
    ).toEqual(["jottacloud"]);
    expect(featuredConnectors().map((candidate) => candidate.id)).not.toContain("jottacloud");
  });

  it("offers Atlassian v2 and Airtable sign-in with a distinct scoped Airtable PAT alternative", () => {
    expect(connectorCatalog().find((e) => e.id === "atlassian")).toMatchObject({
      url: "https://mcp.atlassian.com/v2/mcp",
      auth: { kind: "sign-in" },
    });
    expect(connectorCatalog().find((e) => e.id === "airtable")).toMatchObject({
      url: "https://mcp.airtable.com/mcp",
      auth: { kind: "sign-in" },
    });
    expect(connectorCatalog().find((e) => e.id === "airtable-pat")).toMatchObject({
      url: "https://mcp.airtable.com/mcp",
      auth: {
        kind: "key",
        header: "Authorization",
        prefix: "Bearer",
        keyPage: "https://airtable.com/create/tokens",
      },
    });
  });

  it("uses Asana's documented v2 endpoint with an owned MCP app", () => {
    const entry = connectorCatalog().find((connector) => connector.id === "asana");
    expect(entry).toMatchObject({
      url: "https://mcp.asana.com/v2/mcp",
      auth: {
        kind: "sign-in",
        clientSetup: "registered",
        setupGuide: "https://developers.asana.com/docs/integrating-with-asanas-mcp-server",
      },
    });
    expect(entry?.auth).not.toHaveProperty("requestedScopes");
  });

  it("discloses how hosted gateways handle connected account data before sign-in", () => {
    const entries = connectorCatalog();
    expect(entries.find((entry) => entry.id === "composio")?.auth).toMatchObject({
      kind: "sign-in",
      permissionNotice: expect.stringContaining("United States"),
    });
    expect(entries.find((entry) => entry.id === "zapier")?.auth).toMatchObject({
      kind: "sign-in",
      permissionNotice: expect.stringContaining("through Zapier"),
    });
  });

  it("requires owned confidential client setup for HubSpot without inventing fixed scopes", () => {
    expect(connectorCatalog().find((entry) => entry.id === "hubspot")).toMatchObject({
      displayName: "HubSpot",
      url: "https://mcp.hubspot.com/",
      auth: {
        kind: "sign-in",
        clientSetup: "registered",
        permissionNotice: expect.stringContaining("read and write"),
      },
    });
    const entry = connectorCatalog().find((entry) => entry.id === "hubspot");
    expect(entry?.auth).not.toHaveProperty("requestedScopes");
    expect(featuredConnectors().map((entry) => entry.id)).not.toContain("hubspot");
  });

  it("requires the admin-enabled Box integration's own client without inventing fixed scopes", () => {
    const box = connectorCatalog().find((entry) => entry.id === "box");
    expect(box).toMatchObject({
      url: "https://mcp.box.com/",
      auth: {
        kind: "sign-in",
        clientSetup: "registered",
        setupGuide: "https://developer.box.com/guides/box-mcp/remote/",
        permissionNotice: expect.stringContaining("Box admin"),
      },
    });
    expect(box?.auth).not.toHaveProperty("requestedScopes");
    expect(featuredConnectors().map((entry) => entry.id)).not.toContain("box");
  });

  it("lists generally available Google services with separate consent", () => {
    const google = connectorCatalog().filter((entry) => entry.id.startsWith("google-"));
    expect(google).toHaveLength(6);
    expect(google.map((entry) => entry.displayName)).toEqual([
      "Gmail",
      "Google Drive",
      "Google Calendar",
      "Google Docs",
      "Google Sheets",
      "Google Slides",
    ]);
    expect(new Set(google.map((entry) => entry.url)).size).toBe(google.length);
    for (const entry of google) {
      const service = GOOGLE_WORKSPACE_SERVICES.find((candidate) => candidate.id === entry.id);
      expect(service).toBeDefined();
      expect(entry.auth).toMatchObject({
        kind: "sign-in",
        clientSetup: "registered",
        setupGuide: entry.docs,
        requestedScopes: service?.scopes,
        writeRequestedScopes: service?.writeScopes,
        permissionNotice: expect.stringContaining("read-write or read-only"),
      });
    }
    expect(featuredConnectors().some((entry) => entry.id.startsWith("google-"))).toBe(false);
  });

  it.each(["docs", "sheets", "slides"])(
    "describes the full %s access before consent",
    (product) => {
      const entry = connectorCatalog().find((candidate) => candidate.id === `google-${product}`);
      expect(entry?.docs).toBe(
        `https://developers.google.com/workspace/${product}/api/guides/configure-mcp-server`,
      );
      expect(entry?.description).toMatch(/read and edit all/i);
      expect(entry?.auth).toMatchObject({
        permissionNotice: expect.stringMatching(/all .*Saving requires separate file access/),
      });
    },
  );
  it("offers repository read/write as a separate explicit GitHub preset without changing PAT or profile-read identities", () => {
    const repository = connectorCatalog().find((entry) => entry.id === "github-repositories");
    expect(repository).toMatchObject({
      displayName: "GitHub repositories",
      url: "https://api.githubcopilot.com/mcp/",
      auth: {
        kind: "sign-in",
        clientSetup: "registered",
        requestedScopes: ["read:user", "repo", "offline_access"],
      },
    });
    if (repository === undefined || repository.auth.kind !== "sign-in")
      throw new Error("Expected explicit repository preset");
    expect(repository.auth.permissionNotice).toMatch(
      /read and write.*public and private repositories/i,
    );
    expect(connectorCatalog().find((entry) => entry.id === "github-oauth")?.auth).toMatchObject({
      requestedScopes: ["read:user", "offline_access"],
    });
    expect(connectorCatalog().find((entry) => entry.id === "github")?.auth.kind).toBe("key");
  });

  it("keeps GitHub PAT separate from the bounded registered OAuth App read profile", () => {
    const pat = connectorCatalog().find((entry) => entry.id === "github");
    const app = connectorCatalog().find((entry) => entry.id === "github-oauth");
    expect(pat?.auth).toMatchObject({ kind: "key", header: "Authorization", prefix: "Bearer" });
    expect(app).toMatchObject({
      displayName: "GitHub OAuth App",
      url: pat?.url,
      auth: {
        kind: "sign-in",
        clientSetup: "registered",
        requestedScopes: ["read:user", "offline_access"],
      },
    });
    expect(featuredConnectors().map((entry) => entry.id)).not.toContain("github-oauth");
  });

  it("requires person-owned app setup for Slack public search at the documented transport", () => {
    expect(connectorCatalog().find((entry) => entry.id === "slack")).toMatchObject({
      displayName: "Slack",
      url: "https://mcp.slack.com/mcp",
      auth: {
        kind: "sign-in",
        clientSetup: "registered",
        setupGuide: "https://docs.slack.dev/ai/slack-mcp-server/",
        requestedScopes: ["search:read.public"],
      },
    });
    expect(featuredConnectors().map((entry) => entry.id)).not.toContain("slack");
  });

  it("names each connector once, at an https address, with a key page for every key entry", () => {
    const entries = connectorCatalog();
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(entries.length);
    for (const entry of entries) {
      expect(entry.id).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/);
      expect(new URL(entry.url).protocol).toBe("https:");
      expect(new URL(entry.docs).protocol).toBe("https:");
      expect(entry.description.length).toBeLessThanOrEqual(120);
      if (entry.auth.kind === "key") {
        expect(new URL(entry.auth.keyPage).protocol).toBe("https:");
        expect(entry.auth.header.length).toBeGreaterThan(0);
      }
    }
  });

  it("searches by name, description or keyword and lists everything for an empty query", () => {
    expect(searchConnectorCatalog("  ").length).toBe(connectorCatalog().length);
    expect(searchConnectorCatalog("postgres").map((entry) => entry.id)).toEqual([
      "supabase",
      "neon",
      "prisma",
    ]);
    expect(searchConnectorCatalog("LINEAR").map((entry) => entry.id)).toEqual(["linear"]);
    expect(searchConnectorCatalog("Jira").map((entry) => entry.id)).toEqual(["atlassian"]);
    expect(searchConnectorCatalog("crm").map((entry) => entry.id)).toEqual([
      "hubspot",
      "pipedrive",
    ]);
  });

  it("lists Doop as a sign-in connector at its own address", () => {
    const doop = connectorCatalog().find((entry) => entry.id === "doop");
    expect(doop).toMatchObject({
      displayName: "Doop",
      url: "https://doop.design/mcp",
      auth: { kind: "sign-in" },
    });
    expect(searchConnectorCatalog("doop").map((entry) => entry.id)).toEqual(["doop"]);
  });

  it("features a small hand-picked set from the bundled list, Doop among them", () => {
    const featured = featuredConnectors();
    expect(featured.length).toBeGreaterThanOrEqual(4);
    expect(featured.length).toBeLessThanOrEqual(8);
    expect(featured.map((entry) => entry.id)).toContain("doop");
    expect(featured.some((entry) => entry.auth.kind === "none")).toBe(true);
  });

  it("gives every entry that needs an app you register numbered steps that end at Sign in", () => {
    const registered = connectorCatalog().filter(
      (entry) => entry.auth.kind === "sign-in" && entry.auth.clientSetup === "registered",
    );
    expect(registered.length).toBeGreaterThan(0);
    for (const entry of registered) {
      const steps = entry.auth.kind === "sign-in" ? (entry.auth.setupSteps ?? []) : [];
      expect(steps.length, entry.id).toBeGreaterThanOrEqual(3);
      expect(steps.at(-1), entry.id).toMatch(/sign in/i);
    }
  });
});
