import type { ThreadRoute } from "@octant/contracts/thread-route";
/**
 * Public plugin manifest and component vocabulary. Re-exports the schemas a
 * plugin author needs from `@octant/contracts/extensions`, which stays the
 * canonical definition site because the manifest composes core, widely
 * shared primitives (`ThreadRoute`, `ToolExtensionId`) that this package does
 * not own and should not duplicate.
 */
export {
  ExtensionCapability,
  ExtensionCatalogEntryId,
  ExtensionCatalogEpoch,
  ExtensionCatalogId,
  ExtensionCompatibility,
  ExtensionComponent,
  ExtensionComponentId,
  ExtensionComponentKind,
  ExtensionComponentQualifiedId,
  ExtensionContentDigest,
  EXTENSION_DEBUG_ATTACH_PORT_PLACEHOLDERS,
  EXTENSION_DEBUG_ATTACH_PROCESS_PLACEHOLDERS,
  EXTENSION_DEBUG_LAUNCH_PLACEHOLDERS,
  ExtensionDebugAdapterDeclaration,
  ExtensionDebugAttachDeclaration,
  ExtensionDebugAttachPortArguments,
  ExtensionDebugAttachProcessArguments,
  ExtensionDebugChildAnnouncement,
  ExtensionDebugImportType,
  ExtensionDebugLaunchArguments,
  ExtensionDebugRuntimeId,
  ExtensionLanguageId,
  ExtensionLanguageServerClass,
  ExtensionLanguageServerDeclaration,
  ExtensionLicense,
  ExtensionManifestVersion,
  ExtensionPackageId,
  ExtensionPackageManifest,
  ExtensionPackageVersion,
  ExtensionPlatform,
  ExtensionProviderFamily,
  ExtensionProvenance,
  ExtensionSkillName,
  ExtensionSlug,
  ExtensionSource,
  ExtensionSourceKind,
  ExtensionSourceReference,
  decodeExtensionComponentId,
  decodeExtensionComponentQualifiedId,
  decodeExtensionContentDigest,
  decodeExtensionPackageId,
  decodeExtensionPackageManifest,
} from "@octant/contracts/extensions";
