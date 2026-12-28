import { t } from "../language/translate";

/** What a row's menu calls opening its details, or closing them again. */
export function rowDetailsLabel(shown: boolean): string {
  return shown ? t("Hide details") : t("Show details");
}
