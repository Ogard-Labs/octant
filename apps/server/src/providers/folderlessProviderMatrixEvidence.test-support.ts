import type { ProviderInstance } from "@octant/contracts";
import type { ProviderThreadConformanceEvidence } from "@octant/provider-sdk/thread-conformance";
import type { ProviderConformanceEvidence } from "@octant/provider-sdk/conformance";

export type RegisteredProviderDriverKind = ProviderInstance["driverKind"];

export interface FolderlessProviderMatrixEvidence {
  readonly providerKind: RegisteredProviderDriverKind;
  readonly streamingOrHonestDegradation: boolean;
  readonly attachmentCapabilityHonest: boolean;
  readonly researchCapabilityHonest: boolean;
  readonly normalizedOutcomes: {
    readonly usageCapabilityHonest: boolean;
    readonly citationsCapabilityHonest: boolean;
    readonly citationsNormalized: boolean;
    readonly appManagedToolRoundTrip: boolean;
    readonly interrupted: boolean;
    readonly resumed: boolean;
    readonly failureClassified: boolean;
    readonly released: boolean;
  };
}

interface ProviderEvidenceParts {
  provider?: ProviderConformanceEvidence;
  thread?: ProviderThreadConformanceEvidence;
}

const evidenceByProviderKind = new Map<RegisteredProviderDriverKind, ProviderEvidenceParts>();

export function recordProviderConformanceEvidence(
  providerKind: RegisteredProviderDriverKind,
  provider: ProviderConformanceEvidence,
): void {
  evidenceByProviderKind.set(providerKind, {
    ...evidenceByProviderKind.get(providerKind),
    provider,
  });
}

export function recordProviderThreadConformanceEvidence(
  providerKind: RegisteredProviderDriverKind,
  thread: ProviderThreadConformanceEvidence,
): void {
  evidenceByProviderKind.set(providerKind, {
    ...evidenceByProviderKind.get(providerKind),
    thread,
  });
}

export function readFolderlessProviderMatrixEvidence(
  providerKind: RegisteredProviderDriverKind,
): FolderlessProviderMatrixEvidence | undefined {
  const parts = evidenceByProviderKind.get(providerKind);
  if (parts?.provider === undefined || parts.thread === undefined) return undefined;

  return {
    providerKind,
    streamingOrHonestDegradation: parts.provider.streamedInOrder,
    attachmentCapabilityHonest: parts.thread.nativeAttachmentHonest,
    researchCapabilityHonest: parts.provider.researchCapabilityHonest,
    normalizedOutcomes: {
      usageCapabilityHonest: parts.provider.usageCapabilityHonest,
      citationsCapabilityHonest: parts.provider.citationsCapabilityHonest,
      citationsNormalized: parts.thread.citationsNormalized,
      appManagedToolRoundTrip: parts.thread.appManagedToolRoundTrip,
      interrupted: parts.provider.interrupted,
      resumed: parts.provider.resumed,
      failureClassified: parts.provider.failureClassified,
      released: parts.provider.released && parts.thread.released,
    },
  };
}

export function readProviderConformanceEvidence(
  providerKind: RegisteredProviderDriverKind,
): ProviderConformanceEvidence | undefined {
  return evidenceByProviderKind.get(providerKind)?.provider;
}
