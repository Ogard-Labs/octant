import { isPrivateListenerOrigin } from "@octant/client-runtime/host-routes";
import { useId, useState } from "react";
import { SettingRow, SettingsAddField, SettingsSection } from "../settings/primitives";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";

/** A browser pairs with each computer on that computer's own page, so this only leads there. */
export function BrowserPairingSection() {
  const addressId = useId();
  const problemId = useId();
  const [address, setAddress] = useState("");
  // Said once the field is left or Enter is pressed: red while the address is
  // still being typed would be wrong for every letter of a good one.
  const [read, setRead] = useState(false);
  const origin = address.trim().replace(/\/$/, "");
  const pairingHost = isPrivateListenerOrigin(origin) ? new URL(origin).host : undefined;
  const problem = read && origin !== "" && pairingHost === undefined;
  return (
    <SettingsSection title="Pair another computer">
      <div className="setgroup">
        <SettingRow
          description="Open its private HTTPS address in a new tab and enter the pairing code there."
          htmlFor={addressId}
          label="Computer address"
          scope="app"
          settingId="browser-computer-address"
        >
          <SettingsAddField
            error={
              problem ? (
                <OctantFieldError id={problemId}>
                  Use a private HTTPS address without a path, pairing link or code.
                </OctantFieldError>
              ) : undefined
            }
          >
            <OctantInput
              aria-describedby={problem ? problemId : undefined}
              aria-invalid={problem ? true : undefined}
              aria-label="Computer address"
              autoComplete="off"
              id={addressId}
              onBlur={() => setRead(true)}
              onChange={(event) => {
                setAddress(event.target.value);
                setRead(false);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") setRead(true);
              }}
              placeholder="https://10.0.0.5:8443"
              spellCheck={false}
              type="url"
              value={address}
            />
            {pairingHost === undefined ? null : (
              <a href={`https://${pairingHost}`} rel="noopener noreferrer" target="_blank">
                Open pairing page
              </a>
            )}
          </SettingsAddField>
        </SettingRow>
      </div>
    </SettingsSection>
  );
}
