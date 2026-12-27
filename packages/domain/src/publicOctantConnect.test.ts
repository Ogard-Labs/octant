import { isConnectAddress } from "@octant/contracts/octant-connect";
import { expect, it } from "vitest";
import { PUBLIC_OCTANT_CONNECT } from "./publicOctantConnect";

it("is an address a person can sign in at", () => {
  expect(PUBLIC_OCTANT_CONNECT).toBe("https://connect.octant.sh");
  expect(isConnectAddress(PUBLIC_OCTANT_CONNECT)).toBe(true);
});
