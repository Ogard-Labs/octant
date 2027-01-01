import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { ThreadBoardRowFacts } from "./ThreadBoardCardParts";

it("puts what every thread has in a column and what only some have under the title", () => {
  const { container } = render(
    <ThreadBoardRowFacts
      facts={[
        { key: "waiting", text: "Waiting for a decision or answer." },
        { key: "project", text: "Harbor" },
        { key: "files", text: "2 files" },
        { key: "provider-model", text: "Claude Code", title: "opus" },
        { key: "activity", text: "5m ago" },
      ]}
    />,
  );
  const columns = [...container.querySelectorAll("[data-column]")].map((cell) => [
    cell.getAttribute("data-column"),
    cell.textContent,
  ]);
  expect(columns).toEqual([
    ["project", "Harbor"],
    ["agent", "Claude Code"],
    ["age", "5m ago"],
  ]);
  const extra = container.querySelector(".issuerow-extra");
  expect(extra).toHaveTextContent("Waiting for a decision or answer.2 files");
  expect(screen.getByTitle("opus")).toHaveTextContent("Claude Code");
});
