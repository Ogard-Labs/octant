import { expect, it } from "vitest";
import { sceneRequests } from "./sceneRequests.test-support";

it("accepts a fresh request object at completion and waits for every load of the same URL", () => {
  const requests = sceneRequests();
  const first = () => "http://127.0.0.1:3000/effect.js?v=1";
  const second = () => "http://127.0.0.1:3000/effect.js?v=2";
  requests.started({ url: first });
  requests.started({ url: first });
  requests.started({ url: second });

  requests.ended({ url: first });
  expect(requests.pending.get(first())).toBe(1);
  requests.ended({ url: second });
  expect([...requests.pending.keys()]).toEqual([first()]);
  requests.ended({ url: first });
  expect(requests.pending.size).toBe(0);
});
