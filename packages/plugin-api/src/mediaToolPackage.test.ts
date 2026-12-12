import { describe, expect, it } from "vitest";
import { readMediaToolPackageDocument } from "./mediaToolPackage";

function document(overrides?: {
  readonly portCapabilities?: ReadonlyArray<string>;
  readonly declaredCapabilities?: ReadonlyArray<string>;
  readonly componentCapabilities?: ReadonlyArray<string>;
  readonly entryPoint?: string;
  readonly providerFamilies?: ReadonlyArray<string>;
}) {
  return {
    manifest: {
      manifestVersion: 1,
      slug: "example-media-tool",
      displayName: "Example Media Tool",
      version: "1.0.0",
      license: { kind: "spdx", identifier: "MIT" },
      compatibility: {
        platforms: ["macos", "linux"],
        modes: ["chat", "work", "code"],
        providerFamilies: overrides?.providerFamilies ?? [],
      },
      declaredCapabilities: overrides?.declaredCapabilities ?? [],
      components: [
        {
          id: "captioner",
          kind: "media-tool",
          displayName: "Captioner",
          declaredCapabilities: overrides?.componentCapabilities ?? [],
          entryPoint: overrides?.entryPoint ?? "dist/tool.mjs",
          mediaTool: {
            portCapabilities: overrides?.portCapabilities ?? ["image-description"],
            tools: [
              {
                name: "caption_image",
                description: "Describe an image through the host media port.",
                inputSchema: {
                  type: "object",
                  properties: { image: { type: "string" } },
                  required: ["image"],
                },
              },
            ],
          },
        },
      ],
    },
  };
}

describe("Media tool package documents", () => {
  it("accepts a portable author-owned media-tool module with empty raw capabilities", () => {
    expect(readMediaToolPackageDocument(document()).status).toBe("accepted");
  });

  it("refuses host-assigned fields, raw capabilities, provider-family scoping, and non-JS or escaping entry points", () => {
    const valid = document();
    expect(
      readMediaToolPackageDocument({
        manifest: { ...valid.manifest, extensionId: "30000000-0000-4000-8000-000000000001" },
      }),
    ).toEqual({ status: "refused", reason: "host-assigned-field" });

    expect(
      readMediaToolPackageDocument(
        document({ declaredCapabilities: ["network"], componentCapabilities: ["network"] }),
      ),
    ).toEqual({ status: "refused", reason: "declares-capabilities" });

    expect(
      readMediaToolPackageDocument(
        document({ declaredCapabilities: ["filesystem"], componentCapabilities: [] }),
      ),
    ).toEqual({ status: "refused", reason: "declares-capabilities" });

    expect(readMediaToolPackageDocument(document({ providerFamilies: ["anthropic"] }))).toEqual({
      status: "refused",
      reason: "not-one-media-tool",
    });

    for (const entryPoint of ["bin/tool.sh", "dist/../escape.mjs", "file:tool.mjs"]) {
      expect(readMediaToolPackageDocument(document({ entryPoint }))).toEqual({
        status: "refused",
        reason: "entry-point-invalid",
      });
    }
    for (const entryPoint of ["../escape.mjs", "/abs/tool.mjs"]) {
      expect(readMediaToolPackageDocument(document({ entryPoint }))).toEqual({
        status: "refused",
        reason: "document-invalid",
      });
    }

    expect(readMediaToolPackageDocument({ manifest: valid.manifest, extra: true })).toEqual({
      status: "refused",
      reason: "document-invalid",
    });
  });
});
