import { describe, expect, it, vi } from "vitest";
import { google } from "../../../../docs/design/fixtures/cloud-document-access.json";
import { discoverDriveTools, type DriveCataloguePost } from "./googleDriveDiscovery.test-support";

const [discovery, firstPage, secondPage] = google.posts;
const version = google.metadata["io.modelcontextprotocol/protocolVersion"];

function reply(id: number, result: unknown) {
  return { jsonrpc: "2.0", id, result };
}

function catalogue(page: (id: number) => unknown) {
  return vi.fn(({ message }: DriveCataloguePost) =>
    reply(message.id, message.method === "server/discover" ? discovery?.result : page(message.id)),
  );
}

describe("Google Drive catalogue exchange", () => {
  it("discovers before listing and carries the same metadata and version through an empty page", async () => {
    const post = catalogue((id) => google.posts[id - 1]?.result);
    const tools = await discoverDriveTools(google.resource, {}, post);
    expect(tools).toEqual([{ name: "fixture_edit", inputSchema: { type: "object" } }]);
    expect(post.mock.calls.map(([request]) => request)).toEqual(
      [discovery, firstPage, secondPage].map((step) => ({
        resource: google.resource,
        headers: { ...step?.headers, "Mcp-Protocol-Version": version },
        message: {
          jsonrpc: "2.0",
          id: step?.id,
          method: step?.method,
          params: { ...step?.params, _meta: google.metadata },
        },
      })),
    );
  });

  it.each([
    [google.resource + "?other", {}],
    ["http://drivemcp.googleapis.com/mcp/v1", {}],
    ["https://drivemcp.googleapis.com/mcp/v1/", {}],
    [google.resource, { "mCP-MeTHod": "tools/call" }],
    [google.resource, { "mcp-name": "fixture_edit" }],
    [google.resource, { "Mcp-Protocol-version": "2025-03-26" }],
  ] as const)(
    "refuses an unrelated resource or reserved header before discovery",
    async (resource, headers) => {
      const post = vi.fn();
      await expect(discoverDriveTools(resource, headers, post)).rejects.toThrow(/Google/);
      expect(post).not.toHaveBeenCalled();
    },
  );

  it.each([
    reply(2, discovery?.result),
    { ...reply(1, discovery?.result), jsonrpc: "1.0" },
    { ...reply(1, discovery?.result), error: { code: -32600, message: "Invalid request" } },
    reply(1, { supportedVersions: ["2025-03-26"], capabilities: { tools: {} } }),
    reply(1, { supportedVersions: [version], capabilities: { resources: {} } }),
    reply(1, { supportedVersions: [version], capabilities: { tools: [] } }),
    reply(1, { ...discovery?.result, resultType: "input_required" }),
    reply(1, {}),
  ])("stops at incompatible or uncorrelated discovery %#", async (response) => {
    const post = vi.fn(() => response);
    await expect(discoverDriveTools(google.resource, {}, post)).rejects.toThrow(/Google/);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it.each([
    [reply(2, secondPage?.result), /reply/],
    [reply(3, { tools: {} }), /page/],
    [reply(3, { tools: [{ name: "incomplete" }] }), /page/],
    [reply(3, { tools: [{ name: "", inputSchema: { type: "object" } }] }), /page/],
    [reply(3, { tools: [], nextCursor: 7 }), /cursor/],
    [reply(3, firstPage?.result), /repeated/],
  ] as const)("discards partial results on a bad second page %#", async (response, error) => {
    const replies = [
      reply(1, discovery?.result),
      reply(2, { ...secondPage?.result, nextCursor: "page-2" }),
      response,
    ];
    const post = vi.fn(({ message }: DriveCataloguePost) => replies[message.id - 1]);
    await expect(discoverDriveTools(google.resource, {}, post)).rejects.toThrow(error);
    expect(post).toHaveBeenCalledTimes(3);
  });

  it("stops before page 17 even when every cursor is different", async () => {
    const post = catalogue((id) => ({ tools: [], nextCursor: String(id) }));
    await expect(discoverDriveTools(google.resource, {}, post)).rejects.toThrow(/page limit/);
    expect(post).toHaveBeenCalledTimes(17);
  });

  it("counts tools across pages and accepts exactly 256", async () => {
    const tools = Array.from({ length: 256 }, (_, i) => ({
      name: `tool_${i}`,
      inputSchema: { type: "object" },
    }));
    const post = catalogue((id) =>
      id === 2 ? { tools: tools.slice(0, 255), nextCursor: "last" } : { tools: tools.slice(255) },
    );
    await expect(discoverDriveTools(google.resource, {}, post)).resolves.toEqual(tools);
    const overflow = catalogue((id) =>
      id === 2 ? { tools, nextCursor: "extra" } : secondPage?.result,
    );
    await expect(discoverDriveTools(google.resource, {}, overflow)).rejects.toThrow(
      /exceeds the limit/,
    );
  });
});
