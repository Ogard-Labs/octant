import type { ProviderInstance } from "@octant/contracts/providers";
import { act, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CODEX, GATEWAY, LOCAL } from "../settings/harness/harness.test-support";
import {
  OctantHarnessOffContext,
  octantHarnessOffNotices,
  useOctantHarnessOff,
  useOctantHarnessOffReading,
} from "./octantHarnessOff";
import { PairedProviderAccounts } from "./PairedProviderAccounts";
import { useThreadHarnessOff } from "./useThreadHarnessOff";

const OFF =
  "Octant Harness is off. Turn it on in Settings › Octant Harness, or choose another model.";

const refresh = vi.fn(async () => true);

/** A computer's accounts before any was checked, with the ones its host lets no thread run on. */
function accounts(waiting: ReadonlyArray<ProviderInstance>) {
  const instances = [GATEWAY, LOCAL, CODEX];
  return {
    instances,
    refresh,
    snapshot: {
      instances,
      defaults: { permissionPersistence: "current-session" as const, version: 1 as never },
      observedStates: [],
      ...(waiting.length === 0 ? {} : { threadsOffInstanceIds: waiting.map(({ id }) => id) }),
    },
  };
}

function Reason(props: { readonly account: ProviderInstance }) {
  return (
    <p>
      {props.account.displayName}: {useOctantHarnessOff(props.account.id) ?? "runs threads"}
    </p>
  );
}

function Thread(props: { readonly account: ProviderInstance; readonly open: boolean }) {
  return <p>{useThreadHarnessOff(props.account.id, props.open) ?? "runs threads"}</p>;
}

describe("whether Octant Harness keeps a thread's account back", () => {
  afterEach(() => {
    vi.useRealTimers();
    refresh.mockClear();
  });

  it("reads the accounts the host names, and keeps one reading until the switch changes", () => {
    const { result, rerender } = renderHook(
      ({ waiting }: { readonly waiting: ReadonlyArray<ProviderInstance> }) =>
        useOctantHarnessOffReading(accounts(waiting)),
      { initialProps: { waiting: [GATEWAY, LOCAL] } },
    );
    expect([...result.current.accounts]).toEqual([String(GATEWAY.id), String(LOCAL.id)]);

    // An answer that says the same hands every thread the same reading.
    const before = result.current;
    rerender({ waiting: [GATEWAY, LOCAL] });
    expect(result.current).toBe(before);

    rerender({ waiting: [] });
    expect([...result.current.accounts]).toEqual([]);
  });

  it("asks a paired computer's own switch and names that computer, never this window's", () => {
    const paired = (waiting: ReadonlyArray<ProviderInstance>) => (
      <OctantHarnessOffContext value={{ accounts: new Set([String(LOCAL.id)]) }}>
        <Reason account={LOCAL} />
        <PairedProviderAccounts accounts={accounts(waiting)} computer="Studio">
          <section aria-label="Paired">
            <Reason account={GATEWAY} />
            <Reason account={LOCAL} />
            <Reason account={CODEX} />
          </section>
        </PairedProviderAccounts>
      </OctantHarnessOffContext>
    );
    const { container, rerender } = render(paired([GATEWAY]));
    const there = () =>
      [...screen.getByRole("region", { name: "Paired" }).children].map((line) => line.textContent);
    expect(container.firstElementChild).toHaveTextContent(`Local models: ${OFF}`);
    expect(there()).toEqual([
      "Gateway: Octant Harness is off on Studio. Turn it on there in Settings › Octant Harness, or choose another model.",
      "Local models: runs threads",
      "Codex: runs threads",
    ]);

    rerender(paired([]));
    expect(there()[0]).toBe("Gateway: runs threads");
  });

  it("keeps asking while a thread waits, and stops once it runs or takes no message anyway", async () => {
    vi.useFakeTimers();
    const thread = (
      account: ProviderInstance,
      waiting: ReadonlyArray<ProviderInstance>,
      open = true,
    ) => (
      <PairedProviderAccounts accounts={accounts(waiting)}>
        <Thread account={account} open={open} />
      </PairedProviderAccounts>
    );
    const pass = (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    const { container, rerender } = render(thread(CODEX, [GATEWAY]));
    await pass(60_000);
    expect(refresh).not.toHaveBeenCalled();

    // An archived thread on it still says why, but nobody waits there.
    rerender(thread(GATEWAY, [GATEWAY], false));
    expect(container).toHaveTextContent(OFF);
    await pass(60_000);
    expect(refresh).not.toHaveBeenCalled();

    rerender(thread(GATEWAY, [GATEWAY]));
    expect(container).toHaveTextContent(OFF);
    await pass(10_000);
    // At once, then every five seconds.
    expect(refresh).toHaveBeenCalledTimes(3);

    rerender(thread(GATEWAY, []));
    expect(container).toHaveTextContent("runs threads");
    await pass(60_000);
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it("holds Send with the reason, and says nothing without one", () => {
    expect(octantHarnessOffNotices(undefined)).toEqual([]);
    expect(octantHarnessOffNotices(OFF)).toEqual([
      expect.objectContaining({ holdsSend: true, role: "status", text: OFF }),
    ]);
  });
});
