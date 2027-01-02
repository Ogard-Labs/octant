import { runManagedOnePasswordHelperMain } from "@octant/host-runtime/managed-onepassword-helper";

void runManagedOnePasswordHelperMain().catch(() => {
  process.exit(1);
});
