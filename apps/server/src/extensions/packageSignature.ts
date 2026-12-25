import { createHash, createPublicKey, verify } from "node:crypto";
import {
  decodeExtensionPublisherKeyFingerprint,
  type ExtensionPublisherKeyFingerprint,
} from "@octant/contracts/extensions";
import { Schema } from "effect";
import type { ExtensionArchiveEntry } from "./packageInspector";

export const PACKAGE_SIGNATURE_PATH = "octant-signature.json";
export const PACKAGE_SIGNATURE_FORMAT = "octant-signature/1";

const sha256Hex = Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-f0-9]{64}$/)));

/**
 * A package-relative file path as the signature names it: `/`-separated,
 * with no empty, `.` or `..` segment and no control character, since the
 * signed message holds one path per line.
 */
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

const SignedFile = Schema.Struct({ path: signedPath, sha256: sha256Hex });
type SignedFile = typeof SignedFile.Type;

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
  // Version 1 requires this empty list. It contributes no lines to the signed message.
  protocolVersions: Schema.Tuple([]),
  files: Schema.Array(SignedFile).pipe(Schema.check(Schema.isMaxLength(4096))),
  /** The 32 raw bytes of the Ed25519 public key, in standard base64. */
  publicKey: Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Za-z0-9+/]{43}=$/))),
  /** The 64-byte Ed25519 signature over the signed message, in standard base64. */
  signature: Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Za-z0-9+/]{86}==$/))),
});

const decodePackageSignature = Schema.decodeUnknownResult(PackageSignatureDocument, {
  onExcessProperty: "error",
});

interface PackageIdentity {
  readonly name: string;
  readonly version: string;
}

/** Every line ends in LF. Sort paths by their UTF-8 bytes, including non-BMP characters. */
export function packageSignedMessage(
  content: PackageIdentity & { readonly files: ReadonlyArray<SignedFile> },
): Uint8Array {
  const files = content.files
    .map((file) => ({ ...file, bytes: Buffer.from(file.path) }))
    .sort((left, right) => Buffer.compare(left.bytes, right.bytes));
  const lines = [
    PACKAGE_SIGNATURE_FORMAT,
    `name ${content.name}`,
    `version ${content.version}`,
    ...files.map((file) => `file ${file.sha256} ${file.path}`),
  ];
  return Buffer.from(`${lines.join("\n")}\n`);
}

type PackageSignatureReading =
  | { readonly status: "unsigned" }
  | { readonly status: "signed"; readonly publisherKey: ExtensionPublisherKeyFingerprint }
  | { readonly status: "invalid" };

/**
 * An unsigned package is allowed. When a signature is present, verify it
 * against the identity and file hashes the host read from the package.
 */
export function readPackagePublisherSignature(
  entries: ReadonlyArray<ExtensionArchiveEntry>,
  facts: PackageIdentity,
): PackageSignatureReading {
  const signatureEntry = entries.find((entry) => entry.path === PACKAGE_SIGNATURE_PATH);
  if (signatureEntry === undefined) return { status: "unsigned" };
  if (signatureEntry.kind !== "file" || signatureEntry.content === undefined) {
    return { status: "invalid" };
  }
  const decoded = decodePackageSignature(parseJson(signatureEntry.content));
  if (decoded._tag === "Failure") return { status: "invalid" };
  const document = decoded.success;
  if (document.name !== facts.name || document.version !== facts.version) {
    return { status: "invalid" };
  }

  if (entries.some((entry) => entry.kind !== "file" && entry.kind !== "directory")) {
    return { status: "invalid" };
  }
  const files: Array<SignedFile> = [];
  for (const entry of entries) {
    if (entry.kind !== "file" || entry.path === PACKAGE_SIGNATURE_PATH) continue;
    if (entry.content === undefined) return { status: "invalid" };
    files.push({
      path: entry.path,
      sha256: createHash("sha256").update(entry.content).digest("hex"),
    });
  }
  if (!sameFiles(files, document.files)) return { status: "invalid" };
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
      packageSignedMessage({ ...facts, files }),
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
  computed: ReadonlyArray<SignedFile>,
  listed: ReadonlyArray<SignedFile>,
): boolean {
  if (computed.length !== listed.length) return false;
  const byPath = new Map(listed.map((file) => [file.path, file.sha256]));
  if (byPath.size !== listed.length) return false;
  return computed.every((file) => byPath.get(file.path) === file.sha256);
}

function parseJson(content: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(content)) as unknown;
  } catch {
    return undefined;
  }
}
