import type { ExtensionSource } from "@octant/contracts/extensions";
import {
  CLOUD_MACHINE_PACKAGE_DOCUMENT_PATH,
  readCloudMachinePackageDocument,
  type CloudMachinePackageRefusalReason,
} from "@octant/plugin-api/cloud-machine-package";
import { hostStatedManifest, isRecord, parsePackageDocumentFile } from "./languageServerPackage";
import {
  calculateExtensionPackageDigest,
  type ExtensionArchiveEntry,
  type ResolvedExtensionPackage,
} from "./packageInspector";
import { readPackagePublisherSignature } from "./outsideDriverSignature";

export interface CloudMachinePackageInput {
  readonly layout: "cloud-machine-package";
  readonly source: ExtensionSource;
  readonly format: ResolvedExtensionPackage["format"];
  readonly archiveBytes: number;
  readonly entries: ReadonlyArray<ExtensionArchiveEntry>;
  readonly expectedDigest?: ResolvedExtensionPackage["expectedDigest"];
  readonly appVersion: string;
  readonly platform: NodeJS.Platform;
}

export function readCloudMachinePackage(
  input: CloudMachinePackageInput,
):
  | { readonly status: "accepted"; readonly resolved: ResolvedExtensionPackage }
  | { readonly status: "refused"; readonly reason: CloudMachinePackageRefusalReason } {
  if (input.source.kind !== "local-folder") {
    return { status: "refused", reason: "source-unsupported" };
  }
  const document = parsePackageDocumentFile(input.entries, CLOUD_MACHINE_PACKAGE_DOCUMENT_PATH);
  const reading = readCloudMachinePackageDocument(document);
  if (reading.status === "refused") return reading;
  if (!isRecord(document) || !isRecord(document.manifest)) {
    return { status: "refused", reason: "document-invalid" };
  }
  const entryPoint = reading.document.manifest.components[0]?.entryPoint;
  if (!input.entries.some((entry) => entry.kind === "file" && entry.path === entryPoint)) {
    return { status: "refused", reason: "entry-point-invalid" };
  }
  if (input.entries.some((entry) => entry.executable === true)) {
    return { status: "refused", reason: "ships-executable" };
  }
  const signature = readPackagePublisherSignature(input.entries, {
    name: reading.document.manifest.slug,
    version: reading.document.manifest.version,
  });
  if (signature.status === "invalid") return { status: "refused", reason: "signature-invalid" };
  const manifest = hostStatedManifest(
    "octant.cloud-machine-package",
    input.source,
    document.manifest,
    reading.document.manifest.slug,
    signature.status === "signed" ? signature.publisherKey : undefined,
  );
  const digest = calculateExtensionPackageDigest(manifest, input.entries);
  return {
    status: "accepted",
    resolved: {
      format: input.format,
      archiveBytes: input.archiveBytes,
      manifest: { ...manifest, digest },
      entries: input.entries,
      expectedDigest: input.expectedDigest ?? digest,
      appVersion: input.appVersion,
      platform: input.platform,
    },
  };
}
