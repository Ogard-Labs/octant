import { Schema } from "effect";
import {
  AuthoredPackageManifest,
  isPackageRelativeFile,
  writesHostAssignedField,
} from "./authoredPackageManifest";

export const CLOUD_MACHINE_PACKAGE_DOCUMENT_PATH = "octant-cloud-machine.json";
const shape = Schema.Struct({ manifest: AuthoredPackageManifest });
const decodeShape = Schema.decodeUnknownResult(shape, { onExcessProperty: "error" });
const ALLOWED_CAPABILITIES: ReadonlySet<string> = new Set(["network", "credentials"]);

export type CloudMachinePackageRefusalReason =
  | "document-invalid"
  | "host-assigned-field"
  | "not-one-cloud-machine-target"
  | "declares-capabilities"
  | "entry-point-invalid"
  | "source-unsupported"
  | "ships-executable"
  | "signature-invalid";

/**
 * One bundled JavaScript module implementing a `cloud-machine-target`; runs
 * out-of-process under deny-default confinement with no direct network, reaching
 * its declared provider hosts only through the host's HTTPS port. Installation
 * runs no package scripts or dependency resolution.
 */
export function readCloudMachinePackageDocument(
  value: unknown,
):
  | { readonly status: "accepted"; readonly document: typeof shape.Type }
  | { readonly status: "refused"; readonly reason: CloudMachinePackageRefusalReason } {
  if (writesHostAssignedField(value)) return { status: "refused", reason: "host-assigned-field" };
  const decoded = decodeShape(value);
  if (decoded._tag === "Failure") return { status: "refused", reason: "document-invalid" };
  const manifest = decoded.success.manifest;
  const [component, ...others] = manifest.components;
  if (
    component?.kind !== "cloud-machine-target" ||
    component.cloudMachineTarget === undefined ||
    others.length > 0 ||
    (manifest.primaryComponentId !== undefined &&
      String(manifest.primaryComponentId) !== String(component.id)) ||
    (manifest.contributions?.length ?? 0) > 0 ||
    manifest.compatibility.providerFamilies.length > 0
  ) {
    return { status: "refused", reason: "not-one-cloud-machine-target" };
  }
  if (
    manifest.declaredCapabilities.some((capability) => !ALLOWED_CAPABILITIES.has(capability)) ||
    component.declaredCapabilities.some(
      (capability) =>
        !ALLOWED_CAPABILITIES.has(capability) ||
        !manifest.declaredCapabilities.includes(capability),
    ) ||
    !component.declaredCapabilities.includes("network")
  ) {
    return { status: "refused", reason: "declares-capabilities" };
  }
  if (
    !isPackageRelativeFile(component.entryPoint ?? "") ||
    !/\.m?js$/.test(component.entryPoint ?? "")
  ) {
    return { status: "refused", reason: "entry-point-invalid" };
  }
  return { status: "accepted", document: decoded.success };
}
