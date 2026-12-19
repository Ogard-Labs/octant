import { join } from "node:path";
import { decodeProviderInstanceId, type ProviderInstanceId } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { acpAccountHome } from "./acpAccountHome";

describe("ACP account home", () => {
  const id = decodeProviderInstanceId("80000000-0000-4000-8000-0000000000c1");
  const root = join("managed", id);

  it("keeps the original Google folder names, including on case-insensitive volumes", () => {
    const upper = decodeProviderInstanceId(id.toUpperCase());
    expect(acpAccountHome(root, id, "isolated-google")).toBe(
      join(root, "google-112a6857e4077430a54806223325a4cc"),
    );
    expect(acpAccountHome(root, upper, "isolated-google")).toBe(
      join(root, "google-27af32f6adec11a1f6a87af6ddc792cf"),
    );
  });

  it("refuses non-UUID input before deriving a Google folder", () => {
    expect(() =>
      acpAccountHome(root, "invalid" as ProviderInstanceId, "isolated-google"),
    ).toThrow();
  });

  it("derives isolated account folders for generic ACP separate accounts too", () => {
    const upper = decodeProviderInstanceId(id.toUpperCase());
    expect(acpAccountHome(root, id, "isolated-account")).toBe(
      join(root, "account-112a6857e4077430a54806223325a4cc"),
    );
    expect(acpAccountHome(root, upper, "isolated-account")).toBe(
      join(root, "account-27af32f6adec11a1f6a87af6ddc792cf"),
    );
  });

  it("leaves other sign-ins in the original managed home", () => {
    expect(acpAccountHome(root, id, "provider-owned")).toBe(root);
    expect(acpAccountHome(root, id, "api-key")).toBe(root);
  });
});
