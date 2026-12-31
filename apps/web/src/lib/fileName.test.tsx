import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FileName, splitFileNameTail } from "./fileName";

describe("a file's name in a narrow place", () => {
  it.each([
    ["list.ts", "list", ".ts"],
    // What tells "Button.test.tsx" from "Button.tsx" stands before the extension.
    ["Button.test.tsx", "Button", ".test.tsx"],
    ["theme.module.css", "theme", ".module.css"],
    ["release-2026.12.notes.md", "release-2026.12", ".notes.md"],
    // A long part before the extension is the name itself.
    ["com.example.application.json", "com.example.application", ".json"],
    [".gitignore", ".gitignore", ""],
    [".env.local", ".env", ".local"],
    [".eslintrc.json", ".eslintrc", ".json"],
    ["Makefile", "Makefile", ""],
    ["notes.", "notes.", ""],
  ])("keeps the end of %s whole", (name, head, tail) => {
    expect(splitFileNameTail(name)).toEqual({ head, tail });
  });

  it("holds the whole name, so it is read and copied whole", () => {
    const { container } = render(<FileName name="Button.test.tsx" />);
    expect(container).toHaveTextContent(/^Button\.test\.tsx$/);
  });
});
