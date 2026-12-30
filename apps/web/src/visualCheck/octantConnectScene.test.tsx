import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { OctantConnectScene } from "./octantConnectScene";
import { SCENE_LIST } from "./sceneList";

it("continues with the previous server in the Connect sign-in picture", async () => {
  const scene = SCENE_LIST.find(({ id }) => id === "settings-octant-connect-sign-in");
  if (!scene?.open || !scene.waitFor) throw new Error("Missing Connect sign-in scene steps");

  render(<OctantConnectScene state="ended" />);
  const next = await screen.findByRole("button", { name: "Continue" });
  expect(document.querySelector(scene.open)).toBe(next);
  await userEvent.click(next);
  const provider = await screen.findByRole("button", { name: "Sign in with Google" });
  expect(document.querySelector(scene.waitFor)).toContainElement(provider);
});

it("draws the incoming sign-in request its picture waits for", async () => {
  render(<OctantConnectScene state="signing-in" />);
  await waitFor(() =>
    expect(
      document.querySelector('[aria-label="Incoming sign-in requests"] button'),
    ).not.toBeNull(),
  );
});
