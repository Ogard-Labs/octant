import type { ProviderServerPlacement } from "@octant/provider-sdk/driver";
import { describe, expect, it, vi } from "vitest";

import { SIGNED_IN_HOLD_MS, ServerSignIns, SignedInHold, type ServerSignIn } from "./serverSignIn";

describe("SignedInHold", () => {
  it("holds a signed-in answer for five minutes and no longer", () => {
    let now = 1_000;
    const hold = new SignedInHold<string>(() => now);
    hold.record("account", true);
    now += SIGNED_IN_HOLD_MS - 1;
    expect(hold.holds("account")).toBe(true);
    now += 1;
    expect(hold.holds("account")).toBe(false);
  });

  it("never holds a signed-out answer, and a signed-out answer drops a held one", () => {
    const hold = new SignedInHold<string>(() => 0);
    hold.record("account", false);
    expect(hold.holds("account")).toBe(false);
    hold.record("account", true);
    hold.record("account", false);
    expect(hold.holds("account")).toBe(false);
  });

  it("forgets only the answers whose key matches", () => {
    const hold = new SignedInHold<string>(() => 0);
    hold.record("work:a", true);
    hold.record("work:b", true);
    hold.record("home:a", true);
    hold.forget((key) => key.startsWith("work:"));
    expect(hold.holds("work:a")).toBe(false);
    expect(hold.holds("work:b")).toBe(false);
    expect(hold.holds("home:a")).toBe(true);
  });
});

describe("ServerSignIns", () => {
  const placement = { serverName: "build-box" } as ProviderServerPlacement;

  it("asks a server again only after its signed-in answer expires", async () => {
    let now = 0;
    const read = vi.fn(async (): Promise<ServerSignIn> => ({ status: "signed-in" }));
    const signIns = new ServerSignIns(read, () => now);
    await expect(signIns.read(placement)).resolves.toEqual({ status: "signed-in" });
    await expect(signIns.read(placement)).resolves.toEqual({ status: "signed-in" });
    expect(read).toHaveBeenCalledOnce();
    now += SIGNED_IN_HOLD_MS;
    await signIns.read(placement);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("asks a server every time while it is signed out or cannot answer", async () => {
    const answers: ServerSignIn[] = [
      { status: "signed-out" },
      { status: "refused", message: "unreachable" },
      { status: "signed-out" },
    ];
    const read = vi.fn(async () => answers.shift() ?? { status: "signed-out" as const });
    const signIns = new ServerSignIns(read, () => 0);
    await expect(signIns.read(placement)).resolves.toEqual({ status: "signed-out" });
    await expect(signIns.read(placement)).resolves.toEqual({
      status: "refused",
      message: "unreachable",
    });
    await signIns.read(placement);
    expect(read).toHaveBeenCalledTimes(3);
  });
});
