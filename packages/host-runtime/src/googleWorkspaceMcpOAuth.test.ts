import { describe, expect, it } from "vitest";
import {
  GOOGLE_WORKSPACE_MCP_OAUTH,
  googleWorkspaceMcpScopeMatches,
  googleWorkspaceMcpScopeAccess,
  googleWorkspaceMcpScopes,
  isGoogleWorkspaceMcpDescriptorBinding,
} from "./googleWorkspaceMcpOAuth";

const binding = {
  resource: "https://gmailmcp.googleapis.com/mcp/v1",
  authorizationEndpoint: GOOGLE_WORKSPACE_MCP_OAUTH.authorizationEndpoint,
  tokenEndpoint: GOOGLE_WORKSPACE_MCP_OAUTH.tokenEndpoint,
  clientId: "123-test.apps.googleusercontent.com",
  scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
};

describe("Google Workspace broker binding", () => {
  it.each([
    ["docs", "documents"],
    ["sheets", "spreadsheets"],
    ["slides", "presentations"],
  ] as const)("requires exactly the selected %s scope, including on refresh", (product, scope) => {
    const resource = `https://${product}mcp.googleapis.com/mcp/v1`;
    const write = `https://www.googleapis.com/auth/${scope}`;
    const read = `${write}.readonly`;
    expect(googleWorkspaceMcpScopes(resource)).toEqual([read]);
    expect(googleWorkspaceMcpScopes(resource, "read-write")).toEqual([write]);
    expect(googleWorkspaceMcpScopeAccess(resource, read)).toBe("read-only");
    expect(googleWorkspaceMcpScopeAccess(resource, write)).toBe("read-write");
    expect(googleWorkspaceMcpScopeMatches(resource, write)).toBe(false);
    expect(googleWorkspaceMcpScopeMatches(resource, read, "read-write")).toBe(false);
    for (const scopes of [
      [],
      [read, write],
      [write, write],
      ["", read],
      [` ${read}`],
      ["https://www.googleapis.com/auth/drive.file"],
      ["https://www.googleapis.com/auth/drive.readonly"],
      ["https://www.googleapis.com/auth/gmail.readonly"],
    ]) {
      expect(isGoogleWorkspaceMcpDescriptorBinding({ ...binding, resource, scopes })).toBe(false);
    }
    for (const scopes of [[read], [write]]) {
      expect(isGoogleWorkspaceMcpDescriptorBinding({ ...binding, resource, scopes })).toBe(true);
    }
  });

  it("refuses an endpoint substitution, a non-native client shape, or a confidential client on the public native flow", () => {
    expect(isGoogleWorkspaceMcpDescriptorBinding(binding)).toBe(true);
    expect(
      isGoogleWorkspaceMcpDescriptorBinding({
        ...binding,
        tokenEndpoint: "https://attacker.example/token",
      }),
    ).toBe(false);
    expect(
      isGoogleWorkspaceMcpDescriptorBinding({ ...binding, clientId: "not-a-google-client" }),
    ).toBe(false);
    expect(
      isGoogleWorkspaceMcpDescriptorBinding({
        ...binding,
        clientAuthentication: { secretRef: "not-allowed" },
      }),
    ).toBe(false);
  });

  it("refuses missing, expanded, cross-service, and duplicate token scopes", () => {
    for (const scope of [
      "",
      "https://mail.google.com/",
      "https://www.googleapis.com/auth/drive.readonly",
      `${binding.scopes[0]} https://www.googleapis.com/auth/gmail.send`,
      `${binding.scopes[0]} ${binding.scopes[0]}`,
    ]) {
      expect(googleWorkspaceMcpScopeMatches(binding.resource, scope)).toBe(false);
    }
    expect(googleWorkspaceMcpScopeMatches(binding.resource, binding.scopes.join(" "))).toBe(true);
  });

  it("matches the chosen access and rejects a token that silently gains or loses write scope", () => {
    const read = binding.scopes.join(" ");
    const write = `${read} https://www.googleapis.com/auth/gmail.compose`;
    expect(googleWorkspaceMcpScopeAccess(binding.resource, read)).toBe("read-only");
    expect(googleWorkspaceMcpScopeAccess(binding.resource, write)).toBe("read-write");
    expect(googleWorkspaceMcpScopeMatches(binding.resource, write, "read-only")).toBe(false);
    expect(googleWorkspaceMcpScopeMatches(binding.resource, read, "read-write")).toBe(false);
    expect(googleWorkspaceMcpScopeMatches(binding.resource, write, "read-write")).toBe(true);
  });
});
