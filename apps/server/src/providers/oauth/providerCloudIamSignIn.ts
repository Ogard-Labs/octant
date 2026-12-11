import { randomUUID } from "node:crypto";
import type { EventActor, ProviderInstance, ProviderInstanceId } from "@octant/contracts";
import {
  decodeHostOAuthJournalRecord,
  type HostOAuthDescriptor,
  type HostOAuthJournalRecord,
} from "@octant/contracts/host-oauth";
import {
  AMAZON_BEDROCK_CLOUD_IAM_SIGN_IN,
  amazonBedrockCloudIamDescriptor,
  type CloudIamSignInDescriptor,
} from "@octant/domain";
import { authorizePrincipalAction, type PrincipalKind } from "@octant/domain/remote-access-policy";
import {
  encodeCloudIamCredential,
  readCloudIamCredential,
  sameCloudIamGrant,
} from "@octant/provider-sdk/cloud-iam";
import type { ProviderCredentialStore } from "../credentialBrokerClient";
import type { CloudIamBrokerPort } from "./cloudIamBroker";
import type { HostOAuthService } from "./hostOAuthService";
import type { ProviderOAuthCommand, ProviderOAuthView } from "./providerOAuthRoutes";

/**
 * Cloud single sign-on for one Amazon Bedrock instance. The descriptor is
 * built from the instance's own configuration on every command, never from
 * the request, so the portal, account, role, and signing scope the broker
 * binds the grant to are the ones the server holds. The only flow is the
 * portal's device authorization, and only the host-local command begins it.
 * Terms are acknowledged once per host in the same record every host-driven
 * sign-in uses, and the sign-in is journaled in the same public records,
 * which carry no token, code, or key.
 */
export interface CloudIamSignInDependencies {
  readonly broker: CloudIamBrokerPort;
  readonly terms: Pick<HostOAuthService, "offer" | "acknowledgeTerms">;
  readonly journal: {
    readonly append: (record: HostOAuthJournalRecord, actor?: EventActor) => void;
  };
  readonly credentials?: ProviderCredentialStore;
  readonly readInstance: (instanceId: ProviderInstanceId) => ProviderInstance | undefined;
  /** Where a sign-in the server could not record is reported, without its data. */
  readonly log?: (line: string) => void;
}

export type CloudIamSignInView =
  | { readonly kind: "terms-required"; readonly termsSummary: string }
  | {
      readonly kind: "awaiting-code";
      readonly attemptId: string;
      readonly verificationUri: string;
      readonly userCode: string;
      readonly expiresAt: string;
    }
  | { readonly kind: "waiting" }
  | { readonly kind: "signed-in"; readonly accountLabel: string }
  | { readonly kind: "refused"; readonly reason: CloudIamSignInRefusal };

/**
 * `portal-refused`: the portal's OIDC service refused the client, the start
 * address, or the code; `not-authorized`: the portal does not give this
 * person the account and role.
 */
export type CloudIamSignInRefusal =
  | "local-host-required"
  | "no-cloud-sign-in"
  | "denied"
  | "timeout"
  | "portal-refused"
  | "not-authorized"
  | "unavailable"
  | "invalid";

/** The sign-in an instance's configuration names, or undefined for any other instance. */
export function cloudIamSignInTarget(
  instance: ProviderInstance | undefined,
): { readonly descriptor: CloudIamSignInDescriptor; readonly accountLabel: string } | undefined {
  if (instance?.driverKind !== "amazon-bedrock") return undefined;
  const { cloudIam } = instance.configuration;
  return {
    descriptor: amazonBedrockCloudIamDescriptor(instance.configuration),
    accountLabel: `${String(cloudIam.roleName)} in account ${String(cloudIam.accountId)}`,
  };
}

/**
 * Begin a device-code sign-in for an instance. A remote principal is refused
 * before any broker call; terms not yet acknowledged on this host answer with
 * the sentence to show, and are recorded only when `acknowledgeTerms` says the
 * person accepted them.
 */
export async function beginCloudIamSignIn(input: {
  readonly dependencies: CloudIamSignInDependencies;
  readonly instanceId: ProviderInstanceId;
  readonly principal: PrincipalKind;
  readonly actorId: string;
  readonly actor?: EventActor | undefined;
  readonly acknowledgeTerms: boolean;
}): Promise<
  | { readonly view: CloudIamSignInView; readonly descriptor?: undefined }
  | {
      readonly view: Extract<CloudIamSignInView, { readonly kind: "awaiting-code" }>;
      readonly descriptor: CloudIamSignInDescriptor;
    }
> {
  const { dependencies } = input;
  if (
    authorizePrincipalAction({ principalKind: input.principal, action: "provider.oauth.begin" })
      .kind === "deny"
  ) {
    return { view: { kind: "refused", reason: "local-host-required" } };
  }
  const target = cloudIamSignInTarget(dependencies.readInstance(input.instanceId));
  if (target === undefined) return { view: { kind: "refused", reason: "no-cloud-sign-in" } };
  const termsDescriptor = termsOf(target.descriptor);
  if (input.acknowledgeTerms) {
    const recorded = dependencies.terms.acknowledgeTerms({
      principalKind: input.principal,
      actorId: input.actorId,
      actor: input.actor,
      descriptor: termsDescriptor,
    });
    if (recorded.kind === "refused") return { view: { kind: "refused", reason: "invalid" } };
  }
  if (dependencies.terms.offer(termsDescriptor).oauth.termsRequired) {
    return {
      view: { kind: "terms-required", termsSummary: AMAZON_BEDROCK_CLOUD_IAM_SIGN_IN.termsSummary },
    };
  }
  let raw: unknown;
  try {
    raw = await dependencies.broker.begin({
      descriptor: target.descriptor,
      actorId: input.actorId,
      termsAcknowledgedAt: new Date().toISOString(),
    });
  } catch {
    return { view: refuse(dependencies, target.descriptor, "unavailable", undefined, input.actor) };
  }
  if (
    isRecord(raw) &&
    raw.kind === "awaiting-consent" &&
    raw.flow === "device-code" &&
    typeof raw.attemptId === "string" &&
    typeof raw.verificationUri === "string" &&
    typeof raw.userCode === "string" &&
    typeof raw.expiresAt === "string"
  ) {
    append(
      dependencies,
      {
        name: "host-oauth.sign-in-started",
        descriptorId: target.descriptor.descriptorId,
        attemptId: raw.attemptId,
        flow: "device-code",
      },
      input.actor,
    );
    return {
      descriptor: target.descriptor,
      view: {
        kind: "awaiting-code",
        attemptId: raw.attemptId,
        verificationUri: raw.verificationUri,
        userCode: raw.userCode,
        expiresAt: raw.expiresAt,
      },
    };
  }
  return { view: refuse(dependencies, target.descriptor, refusalOf(raw), undefined, input.actor) };
}

/**
 * Read how an attempt the server began has ended. A finished sign-in stores
 * its pointer only when the instance still names the grant the attempt began
 * with; otherwise (the instance was removed or changed meanwhile) the new
 * grant is forgotten, so no session is left in the broker that nothing names.
 * A grant the new one replaces is forgotten as well.
 */
export async function settleCloudIamSignIn(input: {
  readonly dependencies: CloudIamSignInDependencies;
  readonly instanceId: ProviderInstanceId;
  readonly descriptor: CloudIamSignInDescriptor;
  readonly attemptId: string;
  readonly actor?: EventActor | undefined;
}): Promise<CloudIamSignInView> {
  const { dependencies, descriptor } = input;
  let raw: unknown;
  try {
    raw = await dependencies.broker.status(input.attemptId);
  } catch {
    return { kind: "waiting" };
  }
  if (!isRecord(raw) || raw.kind === "awaiting-consent") return { kind: "waiting" };
  if (raw.kind === "refused" || raw.kind === "unknown") {
    return refuse(dependencies, descriptor, refusalOf(raw), input.attemptId, input.actor);
  }
  if (raw.kind !== "signed-in" || typeof raw.credentialRef !== "string") {
    return refuse(dependencies, descriptor, "unavailable", input.attemptId, input.actor);
  }
  const credentialRef = raw.credentialRef;
  const current = cloudIamSignInTarget(dependencies.readInstance(input.instanceId));
  const pointer = {
    kind: "cloud-iam" as const,
    credentialRef,
    source: descriptor.source,
    scope: descriptor.scope,
  };
  if (
    current === undefined ||
    !sameCloudIamGrant(pointer, current.descriptor) ||
    dependencies.credentials === undefined
  ) {
    await dependencies.broker.revoke(credentialRef).catch(() => undefined);
    return refuse(dependencies, descriptor, "invalid", input.attemptId, input.actor);
  }
  try {
    await forgetReplacedGrant(dependencies, input.instanceId, credentialRef);
    await dependencies.credentials.set(input.instanceId, encodeCloudIamCredential(pointer));
  } catch {
    (dependencies.log ?? console.warn)(
      "[cloud-iam] a sign-in finished but its pointer could not be stored.",
    );
    await dependencies.broker.revoke(credentialRef).catch(() => undefined);
    return refuse(dependencies, descriptor, "unavailable", input.attemptId, input.actor);
  }
  append(
    dependencies,
    {
      name: "host-oauth.sign-in-completed",
      descriptorId: descriptor.descriptorId,
      attemptId: input.attemptId,
      credentialRef,
    },
    input.actor,
  );
  return { kind: "signed-in", accountLabel: current.accountLabel };
}

/**
 * Settings' commands for a cloud sign-in: whether the instance holds one, and
 * Sign out. Settings never begins one: the portal's device code is shown only
 * in the terminal where the person ran `octant provider sign-in`, because a
 * code shown on a page someone else can reach is how device-code phishing
 * works. Every other command is refused before any broker call, and a remote
 * principal's sign-out is refused before the pointer is read.
 */
export async function answerCloudIamSettingsCommand(input: {
  readonly dependencies: CloudIamSignInDependencies | undefined;
  readonly instanceId: ProviderInstanceId;
  readonly kind: ProviderOAuthCommand["kind"];
  readonly principal: PrincipalKind;
  /** Who asked, as the route resolved them; a Sign out is journaled as theirs. */
  readonly actor?: EventActor | undefined;
  /** The window that asked, as the broker's actor for a connect. */
  readonly actorId?: string;
  readonly awsProfile?: string;
  /** One-time 6-digit MFA code for a profile role declaring `mfa_serial`; never persisted. */
  readonly mfaCode?: string;
  readonly accessKeys?: { readonly accessKeyId: string; readonly secretAccessKey: string };
}): Promise<ProviderOAuthView> {
  const { dependencies } = input;
  if (input.kind === "connect-aws-profile" || input.kind === "connect-access-keys") {
    return connectPersonCloudSource(input);
  }
  if (input.kind !== "status" && input.kind !== "sign-out") {
    return { kind: "refused", reason: "terminal-sign-in-only" };
  }
  if (
    input.kind === "sign-out" &&
    authorizePrincipalAction({ principalKind: input.principal, action: "provider.oauth.sign-out" })
      .kind === "deny"
  ) {
    return { kind: "refused", reason: "local-host-required" };
  }
  if (dependencies === undefined) return { kind: "refused", reason: "unavailable" };
  const target = cloudIamSignInTarget(dependencies.readInstance(input.instanceId));
  if (target === undefined) return { kind: "refused", reason: "unsupported-driver" };
  const signedOut = (termsRequired: boolean): ProviderOAuthView => ({
    kind: "signed-out",
    termsRequired,
    termsSummary: AMAZON_BEDROCK_CLOUD_IAM_SIGN_IN.termsSummary,
    accountLabel: target.accountLabel,
  });
  let stored: string | undefined;
  try {
    stored = await dependencies.credentials?.resolve(input.instanceId);
  } catch {
    stored = undefined;
  }
  const pointer = stored === undefined ? undefined : readCloudIamCredential(stored);
  if (input.kind === "status") {
    return pointer !== undefined && sameCloudIamGrant(pointer, target.descriptor)
      ? { kind: "signed-in", accountLabel: target.accountLabel }
      : signedOut(dependencies.terms.offer(termsOf(target.descriptor)).oauth.termsRequired);
  }
  // Sign out: the broker asks the portal to end the session and deletes the
  // grant whatever the portal answers; only then is the pointer deleted, so a
  // grant the broker could not delete stays named and can be signed out again.
  if (stored === undefined || pointer === undefined) return signedOut(false);
  try {
    await forgetCloudIamGrant(dependencies.broker, stored);
    await dependencies.credentials?.delete(input.instanceId);
  } catch {
    return { kind: "refused", reason: "unavailable" };
  }
  append(
    dependencies,
    {
      name: "host-oauth.signed-out",
      descriptorId: target.descriptor.descriptorId,
      credentialRef: pointer.credentialRef,
    },
    input.actor,
  );
  return signedOut(false);
}

/**
 * Connect the person's own AWS profile, or a long-lived key pair they entered,
 * in place of the portal sign-in. A local window or a device the host's own
 * person paired connects one (hub-introduced and restricted remote devices are
 * refused); the profile is read and the keys are kept by the broker alone, so
 * the server stores only the pointer and the journal names only the reference.
 */
async function connectPersonCloudSource(input: {
  readonly dependencies: CloudIamSignInDependencies | undefined;
  readonly instanceId: ProviderInstanceId;
  readonly kind: ProviderOAuthCommand["kind"];
  readonly principal: PrincipalKind;
  readonly actor?: EventActor | undefined;
  readonly actorId?: string;
  readonly awsProfile?: string;
  readonly mfaCode?: string;
  readonly accessKeys?: { readonly accessKeyId: string; readonly secretAccessKey: string };
}): Promise<ProviderOAuthView> {
  const { dependencies } = input;
  if (
    authorizePrincipalAction({ principalKind: input.principal, action: "provider.oauth.begin" })
      .kind === "deny"
  ) {
    return { kind: "refused", reason: "local-host-required" };
  }
  if (dependencies === undefined || dependencies.credentials === undefined)
    return { kind: "refused", reason: "unavailable" };
  const target = cloudIamSignInTarget(dependencies.readInstance(input.instanceId));
  if (target === undefined) return { kind: "refused", reason: "unsupported-driver" };
  if (dependencies.terms.offer(termsOf(target.descriptor)).oauth.termsRequired) {
    return {
      kind: "signed-out",
      termsRequired: true,
      termsSummary: AMAZON_BEDROCK_CLOUD_IAM_SIGN_IN.termsSummary,
      accountLabel: target.accountLabel,
    };
  }
  const source =
    input.kind === "connect-aws-profile" && input.awsProfile !== undefined
      ? { kind: "aws-profile" as const, profileName: input.awsProfile }
      : input.kind === "connect-access-keys" && input.accessKeys !== undefined
        ? { kind: "access-keys" as const, ...input.accessKeys }
        : undefined;
  if (source === undefined || input.actorId === undefined)
    return { kind: "refused", reason: "invalid" };
  let raw: unknown;
  try {
    raw = await dependencies.broker.connect({
      descriptorId: target.descriptor.descriptorId,
      source,
      scope: target.descriptor.scope,
      actorId: input.actorId,
      termsAcknowledgedAt: new Date().toISOString(),
      ...(input.mfaCode === undefined ? {} : { mfaCode: input.mfaCode }),
    });
  } catch {
    return { kind: "refused", reason: "unavailable" };
  }
  if (!isRecord(raw) || raw.kind !== "signed-in" || typeof raw.credentialRef !== "string") {
    const reason = isRecord(raw) ? raw.reason : undefined;
    return {
      kind: "refused",
      reason:
        reason === "sso-sign-in-needed" ||
        reason === "profile-missing" ||
        reason === "process-failed" ||
        reason === "unsupported" ||
        reason === "not-authorized" ||
        reason === "mfa-required" ||
        reason === "mfa-invalid" ||
        reason === "mfa-refused" ||
        reason === "metadata-unreachable" ||
        reason === "role-refused"
          ? `aws-${reason}`
          : "invalid",
    };
  }
  const credentialRef = raw.credentialRef;
  const pointer = {
    kind: "cloud-iam" as const,
    credentialRef,
    source: target.descriptor.source,
    scope: target.descriptor.scope,
  };
  // Resolving a profile can run a credential process or an SSO request; the
  // endpoint may be edited or removed meanwhile, so the grant is stored only
  // if the endpoint still wants it, as a browser sign-in's settle does.
  const current = cloudIamSignInTarget(dependencies.readInstance(input.instanceId));
  if (current === undefined || !sameCloudIamGrant(pointer, current.descriptor)) {
    await dependencies.broker.revoke(credentialRef).catch(() => undefined);
    return { kind: "refused", reason: "invalid" };
  }
  try {
    await forgetReplacedGrant(dependencies, input.instanceId, credentialRef);
    await dependencies.credentials.set(input.instanceId, encodeCloudIamCredential(pointer));
  } catch {
    await dependencies.broker.revoke(credentialRef).catch(() => undefined);
    return { kind: "refused", reason: "unavailable" };
  }
  append(
    dependencies,
    {
      name: "host-oauth.sign-in-completed",
      descriptorId: target.descriptor.descriptorId,
      attemptId: randomUUID(),
      credentialRef,
    },
    input.actor,
  );
  return { kind: "signed-in", accountLabel: target.accountLabel };
}

/**
 * Forget the grant an instance's pointer names: the broker asks the portal to
 * end the session and deletes the grant. The pointer itself is the caller's
 * to delete.
 */
export async function forgetCloudIamGrant(
  broker: Pick<CloudIamBrokerPort, "revoke">,
  stored: string,
): Promise<boolean> {
  const pointer = readCloudIamCredential(stored);
  if (pointer === undefined) return false;
  const answer = await broker.revoke(pointer.credentialRef);
  if (!isRecord(answer) || answer.kind !== "revoked") {
    throw new Error("Octant credential broker could not forget the cloud sign-in.");
  }
  return true;
}

async function forgetReplacedGrant(
  dependencies: CloudIamSignInDependencies,
  instanceId: ProviderInstanceId,
  nextCredentialRef: string,
): Promise<void> {
  let stored: string;
  try {
    stored = (await dependencies.credentials?.resolve(instanceId)) ?? "";
  } catch {
    return;
  }
  const prior = readCloudIamCredential(stored);
  if (prior === undefined || prior.credentialRef === nextCredentialRef) return;
  await dependencies.broker.revoke(prior.credentialRef).catch(() => undefined);
}

/** The terms record's key: the descriptor and terms ids every host-driven sign-in uses. */
function termsOf(
  descriptor: CloudIamSignInDescriptor,
): Pick<HostOAuthDescriptor, "descriptorId" | "termsId"> {
  return {
    descriptorId: descriptor.descriptorId as HostOAuthDescriptor["descriptorId"],
    termsId: descriptor.termsId as HostOAuthDescriptor["termsId"],
  };
}

function refusalOf(raw: unknown): CloudIamSignInRefusal {
  const reason = isRecord(raw) ? raw.reason : undefined;
  switch (reason) {
    case "denied":
    case "timeout":
    case "not-authorized":
    case "unavailable":
      return reason;
    case "exchange-refused":
      return "portal-refused";
    default:
      return isRecord(raw) && raw.kind === "unknown" ? "timeout" : "invalid";
  }
}

function refuse(
  dependencies: CloudIamSignInDependencies,
  descriptor: CloudIamSignInDescriptor,
  reason: CloudIamSignInRefusal,
  attemptId?: string,
  actor?: EventActor,
): CloudIamSignInView {
  append(
    dependencies,
    {
      name: "host-oauth.sign-in-refused",
      descriptorId: descriptor.descriptorId,
      reason,
      ...(attemptId === undefined ? {} : { attemptId }),
    },
    actor,
  );
  return { kind: "refused", reason };
}

/** A record that cannot be journaled is reported by its name alone, never dropped silently. */
function append(
  dependencies: CloudIamSignInDependencies,
  record: Readonly<Record<string, unknown>> & { readonly name: string },
  // Absent for a sign-in begun and followed from the host's own terminal.
  actor?: EventActor,
): void {
  try {
    dependencies.journal.append(decodeHostOAuthJournalRecord(record), actor);
  } catch {
    (dependencies.log ?? console.warn)(`[cloud-iam] could not journal ${record.name}.`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
