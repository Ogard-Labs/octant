import type { ShellSettings } from "@octant/contracts";
import { browserProfileKey } from "@octant/domain";
import { SettingRow, SettingsSection } from "../settings/primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";

const BROWSER_TRANSFER_FILE_LIMIT_CHOICES: ReadonlyArray<number> = [
  10, 25, 50, 100, 250, 500, 1024,
];
const BROWSER_HELD_DOWNLOAD_LIMIT_CHOICES: ReadonlyArray<number> = [5, 10, 20, 50];
const BROWSER_UPLOAD_FILE_COUNT_LIMIT_CHOICES: ReadonlyArray<number> = [1, 5, 10, 20, 50];

export type BrowserTransferSettingsPatch = Partial<
  Pick<
    ShellSettings,
    | "agentBrowserDownloads"
    | "browserTransferFileLimitMegabytes"
    | "browserHeldDownloadLimit"
    | "browserUploadFileCountLimit"
    | "rememberedBrowserTransfers"
  >
>;

export interface BrowserUploadsAndDownloadsSettingsProps {
  readonly settings: Pick<
    ShellSettings,
    | "agentBrowserDownloads"
    | "browserTransferFileLimitMegabytes"
    | "browserHeldDownloadLimit"
    | "browserUploadFileCountLimit"
    | "rememberedBrowserTransfers"
  >;
  readonly onSettingsChange: (
    patch: BrowserTransferSettingsPatch,
  ) => void | boolean | Promise<unknown>;
  readonly disabled?: boolean;
  readonly focusedSetting?: string | undefined;
  /** The Browser page names it without the page's own name; Permissions elsewhere keeps it. */
  readonly title?: string;
}

/**
 * Host-scoped Browser upload and download controls: the direct "Let agents
 * download files" switch, transfer limits, and remembered site transfers.
 * Reused by local Settings › Browser and paired-browser Computer settings › Permissions.
 */
export function BrowserUploadsAndDownloadsSettings(props: BrowserUploadsAndDownloadsSettingsProps) {
  const disabled = props.disabled === true;
  return (
    <SettingsSection
      description="Files an agent sends to a web page or saves from one. With Strict on, Octant asks you first, unless the thread has Full access."
      title={props.title ?? "Browser uploads and downloads"}
    >
      <div className="setgroup">
        <SettingRow
          description="Lets an agent save files from web pages."
          focused={props.focusedSetting === "browser-agent-downloads"}
          label="Let agents download files"
          more="When this is off, only threads with Full access can download. With Strict on, Octant asks you before each download, unless the thread has Full access."
          scope="host"
          settingId="browser-agent-downloads"
        >
          <OctantSwitch
            checked={props.settings.agentBrowserDownloads}
            disabled={disabled}
            label="Let agents download files"
            onCheckedChange={(checked) =>
              void props.onSettingsChange({ agentBrowserDownloads: checked })
            }
          />
        </SettingRow>
        <SettingRow
          description="The largest file an agent may upload or download."
          focused={props.focusedSetting === "browser-transfer-file-limit"}
          label="Largest file"
          scope="host"
          settingId="browser-transfer-file-limit"
        >
          <BrowserTransferLimitSelect
            choices={BROWSER_TRANSFER_FILE_LIMIT_CHOICES}
            disabled={disabled}
            id="browser-transfer-file-limit"
            label="Largest file"
            onChange={(megabytes) =>
              void props.onSettingsChange({ browserTransferFileLimitMegabytes: megabytes })
            }
            optionLabel={(megabytes) =>
              megabytes >= 1024 ? `${String(megabytes / 1024)} GB` : `${String(megabytes)} MB`
            }
            value={props.settings.browserTransferFileLimitMegabytes}
          />
        </SettingRow>
        <SettingRow
          description="How many downloads a page holds until the agent saves them."
          focused={props.focusedSetting === "browser-held-download-limit"}
          label="Downloads kept waiting"
          more="A new download replaces the oldest one still waiting."
          scope="host"
          settingId="browser-held-download-limit"
        >
          <BrowserTransferLimitSelect
            choices={BROWSER_HELD_DOWNLOAD_LIMIT_CHOICES}
            disabled={disabled}
            id="browser-held-download-limit"
            label="Downloads kept waiting"
            onChange={(count) => void props.onSettingsChange({ browserHeldDownloadLimit: count })}
            optionLabel={(count) => `${String(count)} per page`}
            value={props.settings.browserHeldDownloadLimit}
          />
        </SettingRow>
        <SettingRow
          focused={props.focusedSetting === "browser-upload-file-count-limit"}
          label="Files per upload"
          scope="host"
          settingId="browser-upload-file-count-limit"
        >
          <BrowserTransferLimitSelect
            choices={BROWSER_UPLOAD_FILE_COUNT_LIMIT_CHOICES}
            disabled={disabled}
            id="browser-upload-file-count-limit"
            label="Files per upload"
            onChange={(count) =>
              void props.onSettingsChange({ browserUploadFileCountLimit: count })
            }
            optionLabel={(count) => (count === 1 ? "1 file" : `${String(count)} files`)}
            value={props.settings.browserUploadFileCountLimit}
          />
        </SettingRow>
        {props.settings.rememberedBrowserTransfers.map((transfer, index) => (
          <SettingRow
            description={
              transfer.direction === "upload"
                ? `Agents upload files from ${transfer.workspaceRoot} to this site ${rememberedTransferProfile(transfer)} without asking.`
                : `Agents save downloads from this site ${rememberedTransferProfile(transfer)} into ${transfer.workspaceRoot} without asking.`
            }
            key={`${transfer.direction}\0${transfer.origin}\0${transfer.workspaceRoot}\0${transfer.profile === undefined && transfer.privatePage !== true ? "any" : browserProfileKey(transfer.profile)}`}
            label={`${transfer.direction === "upload" ? "Uploads to" : "Downloads from"} ${transfer.origin}`}
            scope="host"
            settingId={`browser-agent-downloads-${index}`}
          >
            <OctantButton
              disabled={disabled}
              onClick={() =>
                void props.onSettingsChange({
                  rememberedBrowserTransfers: props.settings.rememberedBrowserTransfers.filter(
                    (entry) => entry !== transfer,
                  ),
                })
              }
              size="sm"
              type="button"
              variant="secondary"
            >
              Forget
            </OctantButton>
          </SettingRow>
        ))}
      </div>
    </SettingsSection>
  );
}

/** Where a remembered upload or download answer applies: the profile the page was in. */
function rememberedTransferProfile(
  transfer: ShellSettings["rememberedBrowserTransfers"][number],
): string {
  const profile = transfer.profile;
  // Remembered before the page was recorded: it covered every page then and still does.
  if (profile === undefined && transfer.privatePage !== true) return "on any page";
  if (profile === undefined) return "on Private pages";
  if (profile.kind === "personal") return "in the Personal profile";
  return profile.kind === "project" ? "in a Project profile" : "in an added account profile";
}

/** One of the Browser transfer limits; a stored value outside the choices stays selectable. */
function BrowserTransferLimitSelect(props: {
  readonly id: string;
  readonly label: string;
  readonly choices: ReadonlyArray<number>;
  readonly value: number;
  readonly disabled: boolean;
  readonly optionLabel: (value: number) => string;
  readonly onChange: (value: number) => void;
}) {
  const choices = props.choices.includes(props.value)
    ? props.choices
    : [...props.choices, props.value].sort((left, right) => left - right);
  return (
    <OctantSelectField
      aria-label={props.label}
      disabled={props.disabled}
      id={props.id}
      onValueChange={(value) => props.onChange(Number(value))}
      options={choices.map((choice) => ({ id: String(choice), label: props.optionLabel(choice) }))}
      value={String(props.value)}
    />
  );
}
