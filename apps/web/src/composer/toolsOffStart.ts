import type { ModelPickerSelection, PickerGroup } from "@octant/domain";
import { resolveModelContextWindow } from "@octant/domain/model-context-window";
import {
  normalizeOpenAiCompatibleBaseUrl,
  resolveToolsOffDirectRoute,
} from "@octant/domain/provider-policy";
import { createContext } from "react";

// The window supplies these choices before the draft composer loads.
interface ToolsOffStart {
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly onCreate: (prompt: string, selection: ModelPickerSelection) => Promise<boolean>;
}
export const ToolsOffStartContext = createContext<ToolsOffStart | undefined>(undefined);

function directRouteReason(instance: PickerGroup["instance"]): string | undefined {
  if (
    instance.driverKind !== "openai-compatible" &&
    instance.driverKind !== "anthropic-compatible"
  ) {
    return undefined;
  }
  const config = instance.configuration;
  let url: URL;
  try {
    url = new URL(normalizeOpenAiCompatibleBaseUrl(config.baseUrl));
  } catch {
    // Only classify routes for valid endpoints. The host handles invalid account data.
    return undefined;
  }
  const route = resolveToolsOffDirectRoute(config, url);
  return route.status === "unsupported" ? route.message : undefined;
}

// Picker hints only. The host checks the live catalog, credentials, endpoint
// and local window before creating the conversation and again on every send.
export function toolsOffGroups(groups: ReadonlyArray<PickerGroup>): ReadonlyArray<PickerGroup> {
  return groups.map((group) => {
    const { instance } = group;
    const routeReason = directRouteReason(instance);
    return {
      ...group,
      sections: group.sections.map((section) => ({
        ...section,
        models: section.models.map((picker) => {
          if (picker.unavailableReason !== undefined) return picker;
          const { model } = picker;
          const unavailable = (unavailableReason: string) => ({ ...picker, unavailableReason });
          if (
            instance.driverKind !== "ollama" &&
            instance.driverKind !== "openai-compatible" &&
            instance.driverKind !== "anthropic-compatible"
          ) {
            return unavailable("Tools off needs a direct API account or local Ollama.");
          }
          if (model.verification !== "verified" || !model.inputModalities.includes("text")) {
            return unavailable("Refresh the account to verify this text model.");
          }
          if (instance.driverKind === "ollama") {
            if (
              instance.configuration.baseUrl !== "http://127.0.0.1:11434" ||
              model.source !== "discovered" ||
              model.contextLimit === undefined ||
              (model.servedModelId !== undefined && model.servedModelId !== model.id) ||
              !/^[a-z0-9._-]+:[a-z0-9._-]+$/i.test(model.id) ||
              /cloud/i.test(model.id)
            ) {
              return unavailable("Choose a verified local Ollama model on the default endpoint.");
            }
          } else if (
            instance.configuration.authentication === "directory-oauth" ||
            instance.configuration.oauthDescriptorId !== undefined
          ) {
            return unavailable("Choose a direct API account for Tools off.");
          } else if (resolveModelContextWindow(model) === undefined) {
            return unavailable("Set a context window for this model first.");
          } else if (routeReason !== undefined) {
            return unavailable(routeReason);
          }
          return picker;
        }),
      })),
    };
  });
}
