import {
  decodeGoogleToolApprovalChoice,
  type GoogleToolApproval,
  type GoogleToolApprovalChoice,
} from "@octant/contracts/extension-rpc";

export const GOOGLE_MCP_PROTOCOL = "2026-07-28";
export const GOOGLE_MCP_REQUEST_METADATA = {
  "io.modelcontextprotocol/protocolVersion": GOOGLE_MCP_PROTOCOL,
  "io.modelcontextprotocol/clientInfo": { name: "Octant", version: "1.0.0" },
  "io.modelcontextprotocol/clientCapabilities": { elicitation: { form: {} } },
};

export interface GoogleMcpForm {
  readonly requestState: string;
  readonly approval: GoogleToolApproval;
}

export function isMcpInputRequired(value: unknown): boolean {
  return object(value)?.resultType === "input_required";
}

export function readGoogleMcpForm(value: unknown): GoogleMcpForm | undefined {
  const result = object(value);
  const requests = object(result?.inputRequests);
  const request = object(requests?.approval_choice);
  const params = object(request?.params);
  const schema = object(params?.requestedSchema);
  const properties = object(schema?.properties);
  const choiceField = object(properties?.approval_choice);
  const requestState = result?.requestState;
  const title = text(choiceField?.title, 1024);
  const message = text(params?.message, 8192);
  const choices = choiceField?.enum;
  const labels = choiceField?.enumNames;
  if (
    result?.resultType !== "input_required" ||
    typeof requestState !== "string" ||
    requestState.length === 0 ||
    requestState.length > 8192 ||
    requests === undefined ||
    Object.keys(requests).length !== 1 ||
    request?.method !== "elicitation/create" ||
    params?.mode !== "form" ||
    schema?.type !== "object" ||
    properties === undefined ||
    Object.keys(properties).length !== 1 ||
    choiceField?.type !== "string" ||
    title === undefined ||
    message === undefined ||
    !Array.isArray(choices) ||
    !Array.isArray(labels) ||
    choices.length < 2 ||
    choices.length > 6 ||
    choices.length !== labels.length
  )
    return undefined;

  const options: Array<{ choice: GoogleToolApprovalChoice; label: string }> = [];
  for (let i = 0; i < choices.length; i += 1) {
    const label = text(labels[i], 256);
    if (label === undefined) return undefined;
    try {
      const choice = decodeGoogleToolApprovalChoice(choices[i]);
      if (options.some((option) => option.choice === choice)) return undefined;
      options.push({ choice, label });
    } catch {
      return undefined;
    }
  }
  if (
    !options.some(({ choice }) => choice === "ALLOW_ONCE") ||
    !options.some(({ choice }) => choice === "DENY_ONCE")
  )
    return undefined;
  return { requestState, approval: { title, message, choices: options } };
}

function object(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

function text(value: unknown, maximumLength: number): string | undefined {
  if (typeof value !== "string" || value.length > maximumLength || value.includes("\0"))
    return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
