import type { MobileUsageAccount, MobileUsageWindowRow } from "@octant/client-runtime";
import { decodeProviderDriverKind } from "@octant/contracts";
import { driverLabel } from "@octant/domain";
import { usageShareLabel } from "./usagePresentation";
import { t } from "../language/translate";

/**
 * An `@` followed by a dotted domain, anywhere in the text: "me@example.com",
 * "Work (me@example.com)", and a full-width `＠` all match; "@handle" alone has
 * no dotted domain and does not. The native widgets apply the same
 * rule when reading the snapshot.
 */
const EMAIL_ADDRESS = /[@＠][\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+/u;

/**
 * Whether a label looks like it holds an email address. Account labels are
 * typed by the person and are often their sign-in address; the Home Screen
 * widget shows a label only when this says no (maintainer decision,
 * 2026-12-14).
 */
export function looksLikeEmailAddress(label: string): boolean {
  return EMAIL_ADDRESS.test(label);
}

/** One plan window as the widget draws it: the share is always in words. */
export interface UsageWidgetWindowV1 {
  readonly name: string;
  readonly share: string;
  /** 0 to 1, for the bar. */
  readonly fraction: number;
  readonly resetsAt?: string;
}

export interface UsageWidgetAccountV1 {
  readonly provider: string;
  /** The label the person typed, left out when it looks like an email address. */
  readonly label?: string;
  readonly windows: ReadonlyArray<UsageWidgetWindowV1>;
}

export interface UsageWidgetComputerV1 {
  readonly label: string;
  readonly accounts: ReadonlyArray<UsageWidgetAccountV1>;
}

/**
 * The usage snapshot the phone writes for native Usage widgets. It holds
 * no email address, no account, plan, or computer identifier, and no address:
 * only what the Usage screen shows in words. Swift and Kotlin decode this
 * same shape. A change here is a new version.
 */
export interface UsageWidgetSnapshotV1 {
  readonly version: 1;
  readonly updatedAt: string;
  readonly computers: ReadonlyArray<UsageWidgetComputerV1>;
}

/** What one read of one computer gave, as the Usage screen holds it. */
export interface UsageWidgetComputerRead {
  readonly label: string;
  readonly accounts: ReadonlyArray<MobileUsageAccount>;
  /** `providerInstanceId` → the account's label and its driver kind. */
  readonly names: ReadonlyMap<
    string,
    { readonly displayName: string; readonly driverKind?: string }
  >;
  /** When the computer last read these figures; the snapshot is dated by the oldest. */
  readonly refreshedAt?: string;
}

const NEUTRAL_PROVIDER_NAME = t("Provider account");
const OLD_SUFFIX = " (old)";

export function providerName(driverKind: string | undefined): string {
  if (driverKind === undefined) return NEUTRAL_PROVIDER_NAME;
  try {
    return driverLabel(decodeProviderDriverKind(driverKind));
  } catch {
    // A computer newer than this app can name a kind it does not know.
    return NEUTRAL_PROVIDER_NAME;
  }
}

function widgetWindow(row: MobileUsageWindowRow): UsageWidgetWindowV1 {
  return {
    name: row.old === true ? `${row.name}${OLD_SUFFIX}` : row.name,
    share: usageShareLabel(row),
    fraction: Math.max(0, Math.min(1, row.usedPercent / 100)),
    ...(row.resetsAt === undefined ? {} : { resetsAt: row.resetsAt }),
  };
}

function widgetAccount(
  account: MobileUsageAccount,
  names: UsageWidgetComputerRead["names"],
): UsageWidgetAccountV1 | undefined {
  // The same rows the Usage screen draws; an account with no figure has nothing to show.
  const rows =
    account.state === "windows"
      ? account.rows
      : account.state === "failed"
        ? account.staleRows
        : [];
  if (rows.length === 0) return undefined;
  const named = names.get(account.providerInstanceId);
  const provider = providerName(named?.driverKind);
  const typed = named?.displayName.trim();
  const label =
    typed === undefined || typed.length === 0 || typed === provider || looksLikeEmailAddress(typed)
      ? undefined
      : typed;
  return {
    provider,
    ...(label === undefined ? {} : { label }),
    windows: rows.map(widgetWindow),
  };
}

/** Builds the widget's snapshot from the reads the Usage screen made. */
export function buildUsageWidgetSnapshot(input: {
  readonly computers: ReadonlyArray<UsageWidgetComputerRead>;
  readonly updatedAt: Date;
}): UsageWidgetSnapshotV1 {
  return {
    version: 1,
    updatedAt: input.updatedAt.toISOString(),
    computers: input.computers.map((computer) => ({
      label: looksLikeEmailAddress(computer.label) ? t("Your computer") : computer.label,
      accounts: computer.accounts.flatMap((account) => {
        const built = widgetAccount(account, computer.names);
        return built === undefined ? [] : [built];
      }),
    })),
  };
}
