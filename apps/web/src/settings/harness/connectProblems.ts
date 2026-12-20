import {
  CloudAccountId,
  CloudIamRegion,
  CloudIamStartUrl,
  CloudRoleName,
  DirectoryIssuer,
  DirectoryIssuerClientId,
  DirectoryResourceScope,
} from "@octant/contracts";
import { isEndpointLoopbackHostname, ollamaAddressReach } from "@octant/domain";
import { Schema } from "effect";
import {
  isDirectoryGuid,
  parseManualModelIds,
  portalAddress,
} from "../../providers/configuration/configurationValues";
import type { EndpointKind } from "./addEndpointSteps";

/** The Connect step's fields that can be wrong, each with its own line under it. */
export type ConnectField =
  | "name"
  | "url"
  | "key"
  | "tenantId"
  | "clientId"
  | "issuer"
  | "gatewayClientId"
  | "scope"
  | "deployments";

export type ConnectProblems = Partial<Readonly<Record<ConnectField, string>>>;

export interface ConnectValues {
  readonly kind: Exclude<EndpointKind, "amazon-bedrock">;
  readonly name: string;
  readonly url: string;
  /** Whether the step asks for a key here and requires one. */
  readonly keyRequired: boolean;
  /** Whether the key field holds anything; the key itself never leaves its field. */
  readonly keyFilled: boolean;
  /** The organization sign-in's ids, when the step asks for them. */
  readonly directoryIds?: { readonly tenantId: string; readonly clientId: string };
  /** The gateway's own issuer, client and scope, when the step asks for them. */
  readonly gatewayDirectory?: {
    readonly issuer: string;
    readonly clientId: string;
    readonly scope: string;
  };
  /** How many deployments are named, when the step asks for them. */
  readonly deployments?: number;
}

const GUID_PROBLEM = "Enter it as a GUID, such as 6f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f.";

/**
 * What is wrong with each field of an endpoint's Connect step, judged by the
 * rules the host applies when it adds the endpoint, so the step says it under
 * the field instead of the host refusing the whole form. An empty result means
 * Check and add can go ahead.
 */
export function connectProblems(values: ConnectValues): ConnectProblems {
  const problems: Partial<Record<ConnectField, string>> = {};
  if (values.name.trim() === "") problems.name = "Give it a name.";
  const address = addressProblem(values.kind, values.url);
  if (address !== undefined) problems.url = address;
  if (values.keyRequired && !values.keyFilled) problems.key = "Enter its API key.";
  if (values.directoryIds !== undefined) {
    if (!isDirectoryGuid(values.directoryIds.tenantId)) problems.tenantId = GUID_PROBLEM;
    if (!isDirectoryGuid(values.directoryIds.clientId)) problems.clientId = GUID_PROBLEM;
  }
  if (values.gatewayDirectory !== undefined) {
    const { issuer, clientId, scope } = values.gatewayDirectory;
    if (!Schema.is(DirectoryIssuer)(issuer.trim())) {
      problems.issuer = "Enter the https address its sign-in tokens name.";
    }
    if (!Schema.is(DirectoryIssuerClientId)(clientId.trim())) {
      problems.gatewayClientId = "Enter the client ID your organization registered.";
    }
    if (!Schema.is(DirectoryResourceScope)(scope.trim())) {
      problems.scope = "Enter the one scope your gateway requires, such as gateway.models.";
    }
  }
  if (values.deployments !== undefined && values.deployments === 0) {
    problems.deployments = "Name at least one deployment.";
  }
  return problems;
}

/**
 * Why an address is not one the host adds, in plain words: an endpoint off
 * this computer needs HTTPS (Ollama's on your own network may use HTTP), and
 * none carries sign-in details, a query or a fragment.
 */
export function addressProblem(
  kind: Exclude<EndpointKind, "amazon-bedrock">,
  value: string,
): string | undefined {
  const trimmed = value.trim();
  if (trimmed === "") return "Enter its address.";
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return "Enter a web address that starts with https.";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return "Enter a web address that starts with https.";
  }
  if (
    url.username !== "" ||
    url.password !== "" ||
    trimmed.includes("?") ||
    trimmed.includes("#")
  ) {
    return "Leave out sign-in details and anything after ? or #.";
  }
  if (kind === "ollama") {
    if (url.pathname !== "/") return "Enter the address without a path.";
    if (url.protocol === "http:" && ollamaAddressReach(url.hostname) === "public") {
      return "A public address needs HTTPS.";
    }
    return undefined;
  }
  // The host's own test of "this computer": a narrower one here refused
  // 127.0.0.2 and a name under .localhost, which the host adds.
  if (url.protocol === "http:" && !isEndpointLoopbackHostname(url.hostname)) {
    return "Use HTTPS. HTTP works only for this computer.";
  }
  return undefined;
}

/** Amazon Bedrock's Connect fields that can be wrong. */
export type BedrockField =
  | "name"
  | "region"
  | "startUrl"
  | "ssoRegion"
  | "accountId"
  | "roleName"
  | "manualModelIds";

export type BedrockProblems = Partial<Readonly<Record<BedrockField, string>>>;

/** What is wrong with each Amazon Bedrock field, by the rules the host applies. */
export function bedrockProblems(values: Readonly<Record<BedrockField, string>>): BedrockProblems {
  const problems: Partial<Record<BedrockField, string>> = {};
  const text = (field: BedrockField) => values[field].trim();
  if (text("name") === "") problems.name = "Give it a name.";
  if (!Schema.is(CloudIamRegion)(text("region").toLowerCase())) {
    problems.region = "Enter a region such as us-west-2.";
  }
  if (!Schema.is(CloudIamStartUrl)(portalAddress(text("startUrl")))) {
    problems.startUrl = "Enter the portal's address, such as https://<name>.awsapps.com/start.";
  }
  if (!Schema.is(CloudIamRegion)(text("ssoRegion").toLowerCase())) {
    problems.ssoRegion = "Enter a region such as us-east-1.";
  }
  if (!Schema.is(CloudAccountId)(text("accountId").replaceAll("-", "").replaceAll(" ", ""))) {
    problems.accountId = "Enter the 12-digit account ID.";
  }
  if (!Schema.is(CloudRoleName)(text("roleName"))) {
    problems.roleName = "Enter the role's name, such as BedrockUser.";
  }
  const models = parseManualModelIds(text("manualModelIds"));
  if (models.length === 0) problems.manualModelIds = "Name at least one model ID.";
  else if (models.length > 64) problems.manualModelIds = "Name at most 64 model IDs.";
  return problems;
}
