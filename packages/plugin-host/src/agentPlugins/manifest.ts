import type { AgentPluginsDiagnostic } from "./constants";
import { AGENT_PLUGINS_NAME_PATTERN, AGENT_PLUGINS_PLUGIN_SCHEMA } from "./constants";
import { asRecord, fail } from "./errors";

const PERMITTED_MANIFEST_FIELDS = new Set(["$schema", "name", "version", "description", "license"]);

export interface AgentPluginsManifest {
  readonly $schema: typeof AGENT_PLUGINS_PLUGIN_SCHEMA;
  readonly name: string;
  readonly version?: string;
  readonly description?: string;
  readonly license?: string;
}

export interface AgentPluginsManifestResult {
  readonly manifest: AgentPluginsManifest;
  readonly diagnostics: ReadonlyArray<AgentPluginsDiagnostic>;
}

/** Validate the manifest kept alongside a server added in Settings. */
export function validateAgentPluginsManifest(raw: unknown): AgentPluginsManifestResult {
  const diagnostics: AgentPluginsDiagnostic[] = [];
  const record = asRecord(raw, "manifest-invalid", "plugin.json must be a JSON object.");

  const schema = record.$schema;
  if (schema !== AGENT_PLUGINS_PLUGIN_SCHEMA) {
    fail(
      "manifest-schema",
      "plugin.json $schema must identify a locally supported Agent Plugins version.",
    );
  }

  const name = record.name;
  if (typeof name !== "string" || name.length < 1 || name.length > 64) {
    fail("manifest-name", "plugin.json name is required and must be 1–64 characters.");
  }
  if (!AGENT_PLUGINS_NAME_PATTERN.test(name)) {
    fail("manifest-name", "plugin.json name does not match the Agent Plugins name pattern.");
  }

  for (const key of Object.keys(record)) {
    if (!PERMITTED_MANIFEST_FIELDS.has(key)) {
      diagnostics.push({
        code: "unknown-field",
        severity: "warning",
        message: `Ignoring unknown top-level field "${key}".`,
        path: key,
      });
    }
  }

  const version = optionalStringField(record, "version");
  const description = optionalStringField(record, "description");
  const license = optionalStringField(record, "license");

  return {
    manifest: {
      $schema: AGENT_PLUGINS_PLUGIN_SCHEMA,
      name,
      ...(version === undefined ? {} : { version }),
      ...(description === undefined ? {} : { description }),
      ...(license === undefined ? {} : { license }),
    },
    diagnostics,
  };
}

function optionalStringField(record: Record<string, unknown>, field: string): string | undefined {
  const value = record[field];
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    fail("manifest-field-type", `plugin.json ${field} must be a string when present.`);
  }
  return value;
}
