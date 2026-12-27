import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { troubleshootingAccount } from "./troubleshooting.test-fixtures";
import { TroubleshootDialog } from "./TroubleshootDialog";

const read = async () => ({
  host: { version: "0.2.1" },
  providers: { enabled: 1, stopped: 1, unavailable: 1, unknown: 0, unauthenticated: 0 },
});
describe("Troubleshoot Octant", () => {
  it("withholds a planted secret and offers a copy without an eligible model", async () => {
    const send = vi.fn(async () => true);
    const user = userEvent.setup();
    const close = vi.fn();
    render(<TroubleshootDialog read={read} groups={[]} onClose={close} onSend={send} />);
    const draft = await screen.findByLabelText("Problem");
    fireEvent.change(draft, {
      target: { value: "Provider failed to start. My password is planted123" },
    });
    expect(await screen.findByText(/1 unavailable/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Review brief" }));
    expect(screen.getByLabelText<HTMLTextAreaElement>("Brief").value).not.toContain("planted123");
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    expect(screen.getByRole("button", { name: "Copy brief" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(close).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
  });
  it("previews and sends only the reviewed text, without a deselected build", async () => {
    const user = userEvent.setup();
    const send = vi.fn(async () => true);
    const close = vi.fn();
    render(
      <TroubleshootDialog
        read={read}
        groups={troubleshootingAccount().groups}
        onClose={close}
        onSend={send}
      />,
    );
    fireEvent.change(await screen.findByLabelText("Problem"), {
      target: { value: "Startup failed." },
    });
    await user.click(await screen.findByRole("checkbox", { name: /Host 0\.2\.1/ }));
    await user.click(screen.getByRole("button", { name: "Review brief" }));
    const brief = screen.getByLabelText<HTMLTextAreaElement>("Brief");
    expect(screen.getByText(/Send starts a new Tools off thread with/)).toBeVisible();
    expect(brief.value).not.toContain("0.2.1");
    expect(brief.value).toContain("Startup failed.");
    for (const value of [
      "My password is planted123",
      "ghp_" + "a".repeat(32),
      "oak_" + "a".repeat(32) + "_" + "c".repeat(36),
    ]) {
      fireEvent.change(brief, { target: { value } });
      expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Copy brief" })).toBeDisabled();
    }
    fireEvent.change(brief, { target: { value: "Only this reviewed text" } });
    expect(send).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(send).toHaveBeenCalledExactlyOnceWith(
      "Only this reviewed text",
      expect.objectContaining({ modelId: "maple" }),
      expect.objectContaining({ digest: expect.stringMatching(/^[0-9a-f]{64}$/) }),
    );
    expect(close).toHaveBeenCalledOnce();
  });
  it("keeps the draft but clears consent if the account changes even within one host", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    const props = { read, onSend, onClose: vi.fn() };
    const { rerender } = render(
      <TroubleshootDialog {...props} groups={troubleshootingAccount().groups} />,
    );
    await screen.findByText(/1 unavailable/);
    await user.click(screen.getByRole("button", { name: "Review brief" }));
    fireEvent.change(screen.getByLabelText("Brief"), { target: { value: "My edits" } });
    rerender(
      <TroubleshootDialog
        {...props}
        groups={troubleshootingAccount("https://gateway.example/another/").groups}
      />,
    );
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    expect(screen.getByLabelText("Brief")).toHaveValue("My edits");
    expect(onSend).not.toHaveBeenCalled();
  });
  it("allows editing a bug report with incomplete evidence and no automatic filing", async () => {
    const user = userEvent.setup();
    render(
      <TroubleshootDialog read={async () => ({})} groups={[]} onClose={vi.fn()} onSend={vi.fn()} />,
    );
    await user.click(await screen.findByRole("button", { name: "Draft bug report" }));
    const report = screen.getByLabelText<HTMLTextAreaElement>("Bug report");
    expect(report.value).toContain("Host unavailable");
    fireEvent.change(report, { target: { value: "Reproduced twice." } });
    await user.click(screen.getByRole("button", { name: "Copy report" }));
    expect(await navigator.clipboard.readText()).toBe("Reproduced twice.");
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  });
});
