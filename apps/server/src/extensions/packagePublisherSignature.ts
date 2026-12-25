import { createHash, createPublicKey, verify } from "node:crypto";
import { Schema } from "effect";
import {
  decodeExtensionPublisherKeyFingerprint,
  type ExtensionPublisherKeyFingerprint,
} from "@octant/contracts/extensions";
import type { ExtensionArchiveEntry } from "./packageInspector";

export const PACKAGE_SIGNATURE_PATH = "octant-signature.json";
export const PACKAGE_SIGNATURE_FORMAT = "octant-signature/1";

const sha256Hex = Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-f0-9]{64}$/)));

const signedPath = Schema.String.pipe(
  Schema.check(Schema.isMinLength(1)),
  Schema.check(Schema.isMaxLength(1024)),
  Schema.check(
    Schema.makeFilter(
      (path) =>
        // oxlint-disable-next-line no-control-regex -- control characters are what this refuses
        !/[\u0000-\u001f\u007f\\]/.test(path) &&
        !path.startsWith("/") &&
        path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== ".."),
    ),
  ),
);

const PackageSignatureDocument = Schema.Struct({
  format: Schema.Literal(PACKAGE_SIGNATURE_FORMAT),
  name: Schema.String.pipe(
    Schema.check(Schema.isMinLength(1)),
    Schema.check(Schema.isMaxLength(214)),
  ),
  version: Schema.String.pipe(
    Schema.check(Schema.isMinLength(1)),
    Schema.check(Schema.isMaxLength(64)),
  ),
  protocolVersions: Schema.Array(Schema.String).pipe(Schema.check(Schema.isMaxLength(8))),
  files: Schema.Array(Schema.Struct({ path: signedPath, sha256: sha256Hex })).pipe(
    Schema.check(Schema.isMaxLength(4096)),
  ),
  publicKey: Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Za-z0-9+/]{43}=$/))),
  signature: Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Za-z0-9+/]{86}==$/))),
});

const decodePackageSignatureDocument = Schema.decodeUnknownResult(PackageSignatureDocument, {
  onExcessProperty: "error",
});

export interface PackageSignedContent {
  readonly name: string;
  readonly version: string;
  readonly files: ReadonlyArray<{ readonly path: string; readonly sha256: string }>;
}

export function packagePublisherSignedMessage(content: PackageSignedContent): Uint8Array {
  const encoder = new TextEncoder();
  const files = content.files
    .map((file) => ({ ...file, bytes: encoder.encode(file.path) }))
    .sort((left, right) => compareBytes(left.bytes, right.bytes));
  const lines = [
    PACKAGE_SIGNATURE_FORMAT,
    `name ${content.name}`,
    `version ${content.version}`,
    ...files.map((file) => `file ${file.sha256} ${file.path}`),
  ];
  return encoder.encode(lines.map((line) => `${line}\n`).join(""));
}

export type PackageSignatureReading =
  | { readonly status: "unsigned" }
  | { readonly status: "signed"; readonly publisherKey: ExtensionPublisherKeyFingerprint }
  | { readonly status: "invalid" };

/**
 * Checks an optional `octant-signature.json` on an installed package. An
 * unsigned package stays allowed; a signature that does not verify refuses the
 * package, because a publisher who signs is saying an altered copy is not
 * theirs.
 */
export function readPackagePublisherSignature(
  entries: ReadonlyArray<ExtensionArchiveEntry>,
  facts: { readonly name: string; readonly version: string },
): PackageSignatureReading {
  const signatureEntry = entries.find((entry) => entry.path === PACKAGE_SIGNATURE_PATH);
  if (signatureEntry === undefined) return { status: "unsigned" };
  if (signatureEntry.kind !== "file" || signatureEntry.content === undefined) {
    return { status: "invalid" };
  }
  const decoded = decodePackageSignatureDocument(parseJson(signatureEntry.content));
  if (decoded._tag === "Failure") return { status: "invalid" };
  const document = decoded.success;

  if (entries.some((entry) => entry.kind !== "file" && entry.kind !== "directory")) {
    return { status: "invalid" };
  }
  const files: Array<{ readonly path: string; readonly sha256: string }> = [];
  for (const entry of entries) {
    if (entry.kind !== "file" || entry.path === PACKAGE_SIGNATURE_PATH) continue;
    if (entry.content === undefined) return { status: "invalid" };
    files.push({
      path: entry.path,
      sha256: createHash("sha256").update(entry.content).digest("hex"),
    });
  }
  if (!sameFiles(files, document.files)) return { status: "invalid" };
  if (
    document.name !== facts.name ||
    document.version !== facts.version ||
    document.protocolVersions.length !== 0
  ) {
    return { status: "invalid" };
  }

  const rawKey = Buffer.from(document.publicKey, "base64");
  if (rawKey.length !== 32) return { status: "invalid" };
  let verified: boolean;
  try {
    const key = createPublicKey({
      key: { kty: "OKP", crv: "Ed25519", x: rawKey.toString("base64url") },
      format: "jwk",
    });
    verified = verify(
      null,
      packagePublisherSignedMessage({
        name: facts.name,
        version: facts.version,
        files,
      }),
      key,
      Buffer.from(document.signature, "base64"),
    );
  } catch {
    return { status: "invalid" };
  }
  if (!verified) return { status: "invalid" };
  return {
    status: "signed",
    publisherKey: decodeExtensionPublisherKeyFingerprint(
      `ed25519:${createHash("sha256").update(rawKey).digest("hex")}`,
    ),
  };
}

function sameFiles(
  computed: ReadonlyArray<{ readonly path: string; readonly sha256: string }>,
  listed: ReadonlyArray<{ readonly path: string; readonly sha256: string }>,
): boolean {
  if (computed.length !== listed.length) return false;
  const byPath = new Map(listed.map((file) => [file.path, file.sha256]));
  if (byPath.size !== listed.length) return false;
  return computed.every((file) => byPath.get(file.path) === file.sha256);
}

function compareBytes(left: Uint8Array, right: Uint8Array): number {
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return left.length - right.length;
}

function parseJson(content: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(content)) as unknown;
  } catch {
    return undefined;
  }
}
