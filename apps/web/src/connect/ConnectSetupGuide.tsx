import { SettingsFold } from "../settings/primitives";
import { SettingsSetupLink } from "../settings/SettingsSetupLink";
import type { ExternalUrlHost } from "../shell/openExternalUrl";

/** What a person without an Octant Connect does first, on a machine of their own. */
export function ConnectSetupGuide(props: {
  readonly host: ExternalUrlHost | undefined;
  readonly focused: boolean;
}) {
  return (
    <SettingsFold
      focused={props.focused}
      settingId="connect-setup"
      title="Set up your own Octant Connect"
    >
      <ol className="remote-setup__steps">
        <li>
          On a machine that runs Docker Compose and is always on, check out the{" "}
          <SettingsSetupLink host={props.host} href="https://github.com/Ogard-Labs/octant">
            Octant repository
          </SettingsSetupLink>
          . Point three names at it: one for Octant Connect, and <code>share.</code> and{" "}
          <code>content.</code> under it. Leave incoming TCP ports 80 and 443 free and open.
        </li>
        <li>
          From the repository root, run these commands in a shell with your own values. Only the
          address in <code>FIRST_EMAIL</code> may sign in until you add others. The file holds your
          mail password, so only you may read it. To send through Resend, put{" "}
          <code>RESEND_API_KEY</code> and <code>RESEND_FROM</code> in place of the four{" "}
          <code>SMTP_</code> lines.
          <pre className="settings-setup-command">
            <code>{`cat > apps/connect/.env <<'EOF'
CONNECT_DOMAIN=octant.example.com
FIRST_EMAIL=you@example.com
SMTP_HOST=smtp.example.com
SMTP_USER=octant@example.com
SMTP_PASSWORD=...
SMTP_FROM=octant@example.com
EOF
chmod 600 apps/connect/.env
docker compose -f apps/connect/compose.yaml up -d --build`}</code>
          </pre>
        </li>
        <li>
          Open <code>https://octant.example.com/healthz</code> with your own name and check for{" "}
          <code>ok</code>. Then enter the name under Address above.
        </li>
        <li>
          To sign in with Google or another account provider, or without mail, see{" "}
          <SettingsSetupLink
            host={props.host}
            href="https://github.com/Ogard-Labs/octant/tree/main/apps/connect#readme"
          >
            the setup notes
          </SettingsSetupLink>
          .
        </li>
      </ol>
    </SettingsFold>
  );
}
