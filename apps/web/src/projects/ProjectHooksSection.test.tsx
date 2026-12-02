import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ProjectHooksSection } from "./ProjectHooksSection";

afterEach(cleanup);

it("saves a completed hook and refuses to save an incomplete command", () => {
  const onSave = vi.fn(async () => true);
  render(<ProjectHooksSection mode="work" saved={undefined} disabled={false} onSave={onSave} />);
  const save = screen.getByRole("button", { name: "Save hooks" });
  fireEvent.click(screen.getByRole("button", { name: "Add hook" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Check" } });
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByRole("textbox", { name: "Command" }), {
    target: { value: "bun run lint" },
  });
  fireEvent.click(save);
  expect(onSave).toHaveBeenCalledWith([
    expect.objectContaining({
      name: "Check",
      event: "after-turn",
      enabled: true,
      action: { kind: "command", command: "bun run lint", timeoutSeconds: 60 },
      onFailure: "report",
    }),
  ]);
});
