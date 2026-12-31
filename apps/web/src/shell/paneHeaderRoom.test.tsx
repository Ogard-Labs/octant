import { expect, it } from "vitest";
import { headerIsSqueezed } from "./paneHeaderRoom";

const lead = (name: { readonly drawn: number; readonly whole: number }) => {
  const element = document.createElement("div");
  element.innerHTML = `<span class="workspace-pane__grip"><span class="workspace-pane__context"><span class="workspace-pane__context-name">harbor</span></span><span class="workspace-pane__title" data-short>Rename Note to Entry</span></span>`;
  const drawn = element.querySelector(".workspace-pane__context-name");
  Object.defineProperty(drawn, "clientWidth", { value: name.drawn });
  Object.defineProperty(drawn, "scrollWidth", { value: name.whole });
  return element;
};

it("counts a Project's name squeezed to nothing as a header without room", () => {
  expect(headerIsSqueezed(lead({ drawn: 0, whole: 40 }))).toBe(true);
});

it("leaves a name alone that is whole, or cut with its start still readable", () => {
  expect(headerIsSqueezed(lead({ drawn: 20, whole: 20 }))).toBe(false);
  expect(headerIsSqueezed(lead({ drawn: 60, whole: 140 }))).toBe(false);
});
