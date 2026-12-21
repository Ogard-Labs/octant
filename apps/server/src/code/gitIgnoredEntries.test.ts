import { expect, it } from "vitest";
import { createGitCheckout } from "./gitCheckoutFixture.test-support";
import { listGitIgnoredEntries } from "./gitIgnoredEntries";

it("lists ignored directories and files as Git reports them, leaving out tracked node_modules", async () => {
  const checkout = await createGitCheckout(
    {
      ".gitignore": "node_modules/\n.env\n",
      "node_modules/pkg/index.js": "installed",
      "apps/web/node_modules/tracked": "tracked",
      ".env": "fixture",
      "untracked.txt": "other",
    },
    { tracked: [".gitignore", "apps/web/node_modules/tracked"] },
  );
  try {
    expect(await listGitIgnoredEntries(checkout.root, [], new AbortController().signal)).toEqual({
      status: "listed",
      directories: ["node_modules/"],
      files: [".env"],
    });
  } finally {
    await checkout.remove();
  }
});
