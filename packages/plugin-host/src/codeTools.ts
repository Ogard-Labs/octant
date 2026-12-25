import { OCTANT_CREDENTIAL_TOOL_WITHOUT_SECRETS } from "@octant/contracts/credential-request";
import type { CodeToolHostPort, CodeToolSet } from "@octant/plugin-api/code-tools";

const refused = { result: { status: "refused" }, isError: true } as const;
const invalid = { result: { status: "invalid" }, isError: true } as const;
const DEFAULT_HELP =
  "list shows only the declared operations and saved commands this Code turn may use. request opens a private credential card; run-saved asks the person to review a saved command. Neither action returns credentials or approves itself. Plan refuses.";

/** Compose the credential family using only a host-issued capability port. */
export function createCredentialCodeTool(input: {
  readonly name: string;
  readonly description: string;
  readonly port: CodeToolHostPort;
}): CodeToolSet {
  const { port, name } = input;
  const registered = (port.operations()?.length ?? 0) > 0;
  const saved = (port.savedCommands()?.length ?? 0) > 0;
  const offered = registered || saved;
  const actions = [
    "help",
    "list",
    ...(registered ? ["request"] : []),
    ...(saved ? ["run-saved"] : []),
  ];
  let closing: Promise<void> | undefined;
  return {
    definitions: !offered
      ? []
      : [
          {
            ...OCTANT_CREDENTIAL_TOOL_WITHOUT_SECRETS,
            name,
            description: input.description,
            inputSchema: {
              ...OCTANT_CREDENTIAL_TOOL_WITHOUT_SECRETS.inputSchema,
              properties: {
                ...OCTANT_CREDENTIAL_TOOL_WITHOUT_SECRETS.inputSchema.properties,
                operation: { type: "string", enum: actions },
              },
            },
          },
        ],
    close: () => {
      closing ??= port.close();
      return closing;
    },
    execute: async (call) => {
      if (!offered || call.name !== name) return refused;
      let value: unknown;
      try {
        value = call.inputJson.length > 1024 ? undefined : JSON.parse(call.inputJson);
      } catch {
        return invalid;
      }
      if (
        typeof value !== "object" ||
        value === null ||
        !("operation" in value) ||
        Object.keys(value).some((key) => key !== "operation" && key !== "id")
      )
        return invalid;
      const id = "id" in value ? value.id : undefined;
      if (id !== undefined && typeof id !== "string") return invalid;
      switch (value.operation) {
        case "help":
          if (id !== undefined) return invalid;
          if (port.operations() === undefined && port.savedCommands() === undefined) return refused;
          return { result: { tool: name, help: DEFAULT_HELP }, isError: false };
        case "list": {
          if (id !== undefined) return invalid;
          const operations = registered ? port.operations() : undefined;
          const commands = saved ? port.savedCommands() : undefined;
          if (operations === undefined && commands === undefined) return refused;
          return {
            result: {
              operations: operations?.map(({ id, label, reason }) => ({ id, label, reason })) ?? [],
              savedCommands: commands?.map(({ id, label }) => ({ id, label })) ?? [],
            },
            isError: false,
          };
        }
        case "request":
          if (!registered || port.operations() === undefined) return refused;
          return id === undefined
            ? { result: { status: "unsupported-operation" }, isError: true }
            : port.request(id, call.signal);
        case "run-saved":
          if (!saved || port.savedCommands() === undefined) return refused;
          return id === undefined ? invalid : port.runSaved(id, call.signal);
        default:
          return invalid;
      }
    },
  };
}
