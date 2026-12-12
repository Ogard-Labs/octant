import { Schema } from "effect";
import {
  AuthoredPackageManifest,
  isPackageRelativeFile,
  writesHostAssignedField,
} from "./authoredPackageManifest";

export const MEDIA_TOOL_PACKAGE_DOCUMENT_PATH = "octant-media-tool.json";
const shape = Schema.Struct({ manifest: AuthoredPackageManifest });
const decodeShape = Schema.decodeUnknownResult(shape, { onExcessProperty: "error" });

export type MediaToolPackageRefusalReason =
  | "document-invalid"
  | "host-assigned-field"
  | "not-one-media-tool"
  | "declares-capabilities"
  | "entry-point-invalid"
  | "source-unsupported"
  | "ships-executable"
  | "signature-invalid";

/**
 * One bundled JavaScript module implementing a `media-tool` component; runs
 * out-of-process under deny-default confinement with no direct filesystem,
 * shell, network, or credential access, reaching host-owned media capabilities
 * solely through `MediaToolHostPort`. Installation runs no package scripts or
 * dependency resolution.
 */
export function readMediaToolPackageDocument(
  value: unknown,
):
  | { readonly status: "accepted"; readonly document: typeof shape.Type }
  | { readonly status: "refused"; readonly reason: MediaToolPackageRefusalReason } {
  if (writesHostAssignedField(value)) return { status: "refused", reason: "host-assigned-field" };
  const decoded = decodeShape(value);
  if (decoded._tag === "Failure") return { status: "refused", reason: "document-invalid" };
  const manifest = decoded.success.manifest;
  const [component, ...others] = manifest.components;
  if (
    component?.kind !== "media-tool" ||
    component.mediaTool === undefined ||
    others.length > 0 ||
    (manifest.primaryComponentId !== undefined &&
      String(manifest.primaryComponentId) !== String(component.id)) ||
    (manifest.contributions?.length ?? 0) > 0 ||
    manifest.compatibility.providerFamilies.length > 0
  ) {
    return { status: "refused", reason: "not-one-media-tool" };
  }
  if (manifest.declaredCapabilities.length > 0 || component.declaredCapabilities.length > 0) {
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
