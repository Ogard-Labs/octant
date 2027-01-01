import type { ProviderInstance } from "@octant/contracts/providers";
import { render, renderHook, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  CODEX,
  GATEWAY,
  GATEWAY_SEEN,
  LOCAL,
  LOCAL_SEEN,
} from "../settings/harness/harness.test-support";
import {
  OctantHarnessOffContext,
  octantHarnessOffNotices,
  useOctantHarnessOff,
  useOctantHarnessOffReading,
} from "./octantHarnessOff";
import { PairedProviderAccounts } from "./PairedProviderAccounts";

const OFF =
  "Octant Harness is off. Turn it on in Settings › Octant Harness, or choose another model.";
const waits = { threadsOff: "octant-harness-off" } as const;

function Reason(props: { readonly account: ProviderInstance }) {
  return (
    <p>
      {props.account.displayName}: {useOctantHarnessOff(props.account.id) ?? "runs threads"}
    </p>
  );
}

describe("whether Octant Harness keeps a thread's account back", () => {
  it("reads the accounts the host marks, and keeps one reading until the switch changes", () => {
    const seen = (harness: "on" | "off") =>
      new Map([
        [GATEWAY.id, harness === "on" ? GATEWAY_SEEN : { ...GATEWAY_SEEN, ...waits }],
        [LOCAL.id, harness === "on" ? LOCAL_SEEN : { ...LOCAL_SEEN, ...waits }],
      ]);
    const { result, rerender } = renderHook(
      ({ harness }: { readonly harness: "on" | "off" }) =>
        useOctantHarnessOffReading(seen(harness)),
      { initialProps: { harness: "off" } },
    );
    expect([...result.current.accounts]).toEqual([String(GATEWAY.id), String(LOCAL.id)]);

    // A check that answers the same hands every thread the same reading.
    const before = result.current;
    rerender({ harness: "off" });
    expect(result.current).toBe(before);

    rerender({ harness: "on" });
    expect([...result.current.accounts]).toEqual([]);
  });

  it("asks a paired computer's own switch and names that computer, never this window's", () => {
    const paired = (harness: "on" | "off", computer?: string) => (
      <OctantHarnessOffContext value={{ accounts: new Set([String(LOCAL.id)]) }}>
        <Reason account={LOCAL} />
        <PairedProviderAccounts
          computer={computer}
          instances={[GATEWAY, LOCAL, CODEX]}
          observedByInstance={
            new Map([
              [GATEWAY.id, harness === "on" ? GATEWAY_SEEN : { ...GATEWAY_SEEN, ...waits }],
              [LOCAL.id, LOCAL_SEEN],
            ])
          }
        >
          <section aria-label="Paired">
            <Reason account={GATEWAY} />
            <Reason account={LOCAL} />
            <Reason account={CODEX} />
          </section>
        </PairedProviderAccounts>
      </OctantHarnessOffContext>
    );
    const { container, rerender } = render(paired("off", "Studio"));
    const there = () =>
      [...screen.getByRole("region", { name: "Paired" }).children].map((line) => line.textContent);
    expect(container.firstElementChild).toHaveTextContent(`Local models: ${OFF}`);
    expect(there()).toEqual([
      "Gateway: Octant Harness is off on Studio. Turn it on there in Settings › Octant Harness, or choose another model.",
      "Local models: runs threads",
      "Codex: runs threads",
    ]);

    rerender(paired("on", "Studio"));
    expect(there()[0]).toBe("Gateway: runs threads");
  });

  it("holds Send with the reason, and says nothing without one", () => {
    expect(octantHarnessOffNotices(undefined)).toEqual([]);
    expect(octantHarnessOffNotices(OFF)).toEqual([
      expect.objectContaining({ holdsSend: true, role: "status", text: OFF }),
    ]);
  });
});
