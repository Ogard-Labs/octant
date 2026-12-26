// Lets the app's web view load a page over plain HTTP from the phone's own
// 127.0.0.1, where Octant's forwarder answers for a paired computer's dev
// server. A release build of an Android app refuses all plain HTTP; this
// opens that one address and leaves every other refused. iOS needs nothing:
// its transport security does not hold a loopback address to HTTPS.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { withAndroidManifest, withDangerousMod, type ConfigPlugin } from "expo/config-plugins";

const RESOURCE = "octant_network_security";

export const NETWORK_SECURITY_XML = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">127.0.0.1</domain>
  </domain-config>
</network-security-config>
`;

/**
 * A development build loads its code from Metro by plain HTTP on any address.
 * Android ignores the template's own allowance for that once a build has a
 * configuration like the one above, so those builds carry this one instead.
 */
export const DEVELOPMENT_NETWORK_SECURITY_XML = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="true" />
</network-security-config>
`;

const FILES = {
  main: NETWORK_SECURITY_XML,
  debug: DEVELOPMENT_NETWORK_SECURITY_XML,
  debugOptimized: DEVELOPMENT_NETWORK_SECURITY_XML,
} as const;

const withFiles: ConfigPlugin = (config) =>
  withDangerousMod(config, [
    "android",
    (mod) => {
      for (const [variant, xml] of Object.entries(FILES)) {
        const folder = join(mod.modRequest.platformProjectRoot, "app/src", variant, "res/xml");
        mkdirSync(folder, { recursive: true });
        writeFileSync(join(folder, `${RESOURCE}.xml`), xml, "utf8");
      }
      return mod;
    },
  ]);

const withManifest: ConfigPlugin = (config) =>
  withAndroidManifest(config, (mod) => {
    const application = mod.modResults.manifest.application?.[0];
    if (application === undefined) return mod;
    const attrs = application.$ as Record<string, string>;
    attrs["android:networkSecurityConfig"] = `@xml/${RESOURCE}`;
    return mod;
  });

const withOctantSiteLoopback: ConfigPlugin = (config) => withManifest(withFiles(config));

export default withOctantSiteLoopback;
