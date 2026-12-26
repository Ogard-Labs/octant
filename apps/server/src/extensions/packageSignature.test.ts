import { ExtensionSource } from "@octant/contracts/extensions";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { readDebugAdapterPackage } from "./debugAdapterPackage";
import { readLanguageServerPackage } from "./languageServerPackage";
import { inspectExtensionPackage, type ExtensionArchiveEntry } from "./packageInspector";
import { readPackagePublisherSignature } from "./packageSignature";
import { signPackageEntries } from "./packageSignatureTestFixtures";

const facts = { name: "lua-language", version: "1.0.0" };

// A signature from the original v1 signer. Each file
// contains its own path. U+FF5E sorts before U+1F600 in UTF-8 and after it in UTF-16.
const document = {
  format: "octant-signature/1",
  ...facts,
  protocolVersions: [],
  files: [
    {
      path: "lib/\u{1F600}.json",
      sha256: "bd41d169674d2d9bd269aa82c707e0c0c4f39aab1f2fdb1a0372c2279c35c43f",
    },
    {
      path: "lib/\uFF5E.json",
      sha256: "0646ef1d2552752f230fd198e3e4b686af2e05d663aa917ee531c1fab7992636",
    },
    {
      path: "bin/server",
      sha256: "711be85df61e236c12382140cd25ec6a9f58c159b403ee3e893445bd28a34e6b",
    },
  ],
  publicKey: "R7KuIg7TRFBlHlLGm9RD3SpegavPK0P5f4zfiegAQDc=",
  signature:
    "PqO2jbVF2RwD1LGop2sO2iukJG6Qq0IFthL1t38xlvI5IcuNZWhTarVoRfWdlBD8c9gDOP/AhPFRQVnYU0uuDw==",
};
const files: ReadonlyArray<ExtensionArchiveEntry> = document.files.map(({ path }) => ({
  path,
  kind: "file",
  content: Buffer.from(path),
}));

function signature(overrides: Readonly<Record<string, unknown>> = {}): ExtensionArchiveEntry {
  return {
    path: "octant-signature.json",
    kind: "file",
    content: Buffer.from(JSON.stringify({ ...document, ...overrides })),
  };
}

describe("package publisher signatures", () => {
  it("verifies the original v1 bytes with UTF-8 path order, LF endings and no protocol lines", () => {
    expect(readPackagePublisherSignature([...files, signature()], facts)).toEqual({
      status: "signed",
      publisherKey: "ed25519:5284236367f3131feb358106f05cb5b92cbaa990862c26e7a39a56a10f85ab20",
    });
  });

  it("requires the empty protocol list, exact fields, file hashes and a valid signature", () => {
    for (const overrides of [
      { format: "octant-signature/2" },
      { protocolVersions: undefined },
      { protocolVersions: ["example/1"] },
      { privateKey: "unexpected" },
      { files: document.files.map((file) => ({ ...file, sha256: "0".repeat(64) })) },
      { files: [...document.files, document.files[0]] },
      { publicKey: `A${document.publicKey.slice(1)}` },
      { signature: `A${document.signature.slice(1)}` },
    ]) {
      expect(
        readPackagePublisherSignature([...files, signature(overrides)], facts),
        Object.keys(overrides)[0],
      ).toEqual({
        status: "invalid",
      });
    }
  });

  it("treats a malformed or unreadable signature file as invalid", () => {
    const path = "octant-signature.json";
    const invalid: ReadonlyArray<ExtensionArchiveEntry> = [
      { path, kind: "directory" },
      { path, kind: "file" },
      { path, kind: "file", content: Buffer.from("{") },
      { path, kind: "file", content: Buffer.from([0xff]) },
    ];
    for (const entry of invalid) {
      expect(readPackagePublisherSignature([...files, entry], facts)).toEqual({
        status: "invalid",
      });
    }
  });

  it("refuses another name or version, missing or extra files, links and unreadable entries", () => {
    const entries = [...files, signature()];
    for (const other of [
      { ...facts, name: "different" },
      { ...facts, version: "1.0.1" },
    ]) {
      expect(readPackagePublisherSignature(entries, other)).toEqual({ status: "invalid" });
    }
    expect(readPackagePublisherSignature(entries.slice(1), facts)).toEqual({ status: "invalid" });
    const extraEntries: ReadonlyArray<ExtensionArchiveEntry> = [
      { path: "extra", kind: "file", content: Buffer.from("extra") },
      { path: "link", kind: "symlink" },
      { path: "link", kind: "hardlink" },
      { path: "missing", kind: "file" },
    ];
    for (const entry of extraEntries) {
      expect(readPackagePublisherSignature([...entries, entry], facts)).toEqual({
        status: "invalid",
      });
    }
  });

  it("refuses unsafe paths even if the signature covers them", () => {
    for (const path of ["a\nfile x", "../server", "/server", "lib//server", "lib/./x", "a\\b"]) {
      const file = { path, kind: "file", content: Buffer.from("data") } as const;
      const { entry } = signPackageEntries([file], facts);
      expect(readPackagePublisherSignature([file, entry], facts)).toEqual({ status: "invalid" });
    }
  });
});

describe.each(["language-server", "debug-adapter"] as const)(
  "%s publisher verification",
  (kind) => {
    const declaration =
      kind === "language-server"
        ? { languageServer: { languages: ["lua"], launchClass: "static" } }
        : {
            debugAdapter: {
              runtimes: ["lua"],
              launchArguments: { program: "{{program}}" },
              importTypes: [],
              debugPorts: 0,
            },
          };
    const manifest = {
      manifestVersion: 1,
      slug: facts.name,
      displayName: "Lua",
      version: facts.version,
      license: { kind: "spdx", identifier: "MIT" },
      provenance: { publisher: "Example", canonicalUrl: "https://example.test/lua" },
      compatibility: { platforms: ["macos"], modes: ["code"], providerFamilies: [] },
      declaredCapabilities: ["filesystem"],
      components: [
        {
          id: kind,
          kind,
          displayName: "Lua",
          declaredCapabilities: ["filesystem"],
          entryPoint: "bin/lua",
          ...declaration,
        },
      ],
    };
    const entries: ReadonlyArray<ExtensionArchiveEntry> = [
      {
        path: `octant-${kind}.json`,
        kind: "file",
        content: Buffer.from(JSON.stringify({ manifest })),
      },
      { path: "bin/lua", kind: "file", executable: true, content: Buffer.from("binary") },
    ];

    function read(entries: ReadonlyArray<ExtensionArchiveEntry>) {
      const input = {
        source: Schema.decodeUnknownSync(ExtensionSource)({
          kind: "local-folder",
          sourceRef: "local-lua",
        }),
        format: "directory",
        archiveBytes: 1024,
        entries,
        appVersion: "1.0.0",
        platform: "darwin",
      } as const;
      return kind === "language-server"
        ? readLanguageServerPackage({ ...input, layout: "language-server-package" })
        : readDebugAdapterPackage({ ...input, layout: "debug-adapter-package" });
    }

    it("records the verified key in provenance and leaves unsigned packages without a key", () => {
      const { entry, fingerprint } = signPackageEntries(entries, facts);
      const signed = read([...entries, entry]);
      const unsigned = read(entries);
      if (signed.status !== "accepted" || unsigned.status !== "accepted") {
        throw new Error("expected accepted packages");
      }
      expect(inspectExtensionPackage(signed.resolved).manifest.provenance.publisherKey).toBe(
        fingerprint,
      );
      expect(
        inspectExtensionPackage(unsigned.resolved).manifest.provenance.publisherKey,
      ).toBeUndefined();
    });

    it("refuses a binary changed after signing", () => {
      const { entry } = signPackageEntries(entries, facts);
      const changed = entries.map((file) =>
        file.executable ? { ...file, content: Buffer.from("changed") } : file,
      );
      expect(read([...changed, entry])).toEqual({ status: "refused", reason: "signature-invalid" });
    });
  },
);
