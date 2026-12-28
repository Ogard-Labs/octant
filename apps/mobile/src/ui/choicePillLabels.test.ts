import { expect, it } from "vitest";
import { choiceMenuLabel, choicePillLabels } from "./choicePillLabels";

it("keeps the action on the button when the destination has its own caption", () => {
  const options = [{ id: "empty", label: "Without a folder" }];
  expect(
    choicePillLabels({
      title: "Choose project",
      options,
      selected: "empty",
      selectedLabel: "Choose project",
    }),
  ).toEqual({ label: "Choose project", spoken: "Choose project" });
  expect(options.map(choiceMenuLabel)).toEqual(["Without a folder"]);
});

it("distinguishes repeated project names in the native menu and spoken selection", () => {
  const options = [
    { id: "one", label: "Atlas", detail: "work/atlas" },
    { id: "two", label: "Atlas", detail: "personal/atlas" },
  ];
  expect(options.map(choiceMenuLabel)).toEqual(["Atlas · work/atlas", "Atlas · personal/atlas"]);
  expect(choicePillLabels({ title: "Projects", selected: "two", options })).toEqual({
    label: "Atlas",
    spoken: "Projects, Atlas · personal/atlas",
  });
  expect(choicePillLabels({ title: "Projects", selected: "", options })).toEqual({
    label: "Projects",
    spoken: "Projects",
  });
});
