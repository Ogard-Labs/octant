import { describe, expect, it, vi } from "vitest";
import { DeviceOwnership, type DeviceUse } from "./deviceOwnership";

function use(id: string, project = "project"): DeviceUse {
  const actor = id as DeviceUse["actor"];
  return {
    owner: {
      id: actor,
      title: "Private title",
      projectId: project as never,
      bindingRevisionId: "binding" as never,
      checkoutId: "checkout" as never,
    },
    actor,
    id: "phone",
    operation: "open",
    input: false,
  };
}

function begin(ownership: DeviceOwnership, action: DeviceUse) {
  const claim = ownership.begin(action);
  if (claim.kind !== "claimed") throw new Error(claim.error);
  return claim;
}

describe("agent device ownership", () => {
  it("fences a revoked call through settlement and never restores its claim", () => {
    const ownership = new DeviceOwnership();
    const first = begin(ownership, use("one"));
    expect(ownership.refusal(use("one"))?.error).toBe("device-busy");
    const denied = ownership.refusal(use("two", "another project"));
    expect(denied?.message).toContain("one");
    expect(denied?.message).not.toContain("Private title");
    ownership.releaseInvalid(() => false);
    expect(first.current()).toBe(false);
    expect(ownership.refusal(use("two"))?.error).toBe("device-busy");
    first.finish(true);
    begin(ownership, use("two")).finish(true);
    ownership.reconcile(new Set(["phone"]));
    expect(ownership.refusal(use("one"))?.error).toBe("device-in-use");
    ownership.reconcile(new Set());
    expect(ownership.refusal(use("one"))).toBeUndefined();
    ownership.close();
    expect(ownership.begin(use("one"))).toMatchObject({
      kind: "refused",
      error: "device-unavailable",
    });
  });

  it("renews only successful uses and protects a boot while inventory still shows it off", () => {
    let now = 0;
    const ownership = new DeviceOwnership(() => now);
    const boot = begin(ownership, { ...use("one"), operation: "boot" });
    ownership.reconcile(new Set());
    expect(boot.current()).toBe(true);
    boot.finish(true);
    now += 9 * 60_000;
    begin(ownership, use("one")).finish(true);
    now += 9 * 60_000;
    begin(ownership, use("one")).finish(false);
    expect(ownership.refusal(use("two"))?.error).toBe("device-in-use");
    now += 60_000;
    expect(ownership.refusal(use("two"))).toBeUndefined();
  });

  it("retires a child's restart record when a device stops after idle expiry", () => {
    let now = 0;
    const ownership = new DeviceOwnership(() => now);
    const forget = vi.fn();
    ownership.childBoot("phone", "child", forget);
    begin(ownership, use("child")).finish(true);
    now += 10 * 60_000;
    expect(ownership.refusal(use("other"))).toBeUndefined();
    expect(forget).not.toHaveBeenCalled();
    ownership.reconcile(new Set());
    expect(forget).toHaveBeenCalledOnce();
  });

  it("lets a late user retire a failed child shutdown even after the child closed", async () => {
    const ownership = new DeviceOwnership();
    const forget = vi.fn();
    ownership.childBoot("phone", "child", forget);
    expect(await ownership.cleanUp("phone", "child", async () => false)).toBe(false);
    expect(forget).not.toHaveBeenCalled();
    begin(ownership, use("lead")).finish(true);
    expect(forget).toHaveBeenCalledOnce();
    const stop = vi.fn(async () => true);
    expect(await ownership.cleanUp("phone", "child", stop, forget)).toBe(true);
    expect(stop).not.toHaveBeenCalled();
  });

  it("excludes agent calls during restart cleanup and yields to person input during the probe", async () => {
    const ownership = new DeviceOwnership();
    const probe = Promise.withResolvers<void>();
    const stop = vi.fn();
    const forget = vi.fn();
    const cleanup = ownership.cleanUp(
      "phone",
      "child",
      async (current) => {
        await probe.promise;
        if (!current()) return false;
        stop();
        return true;
      },
      forget,
    );
    expect(ownership.refusal(use("one"))?.error).toBe("device-busy");
    ownership.personUsed("phone");
    probe.resolve();
    expect(await cleanup).toBe(true);
    expect(stop).not.toHaveBeenCalled();
    expect(forget).toHaveBeenCalledOnce();
    expect(ownership.refusal({ ...use("one"), input: true })?.error).toBe(
      "device-observation-stale",
    );
  });
});
