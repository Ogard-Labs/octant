import { useState } from "react";
import { Alert, Platform } from "react-native";
import { loadLanguageChoice, saveLanguageChoice } from "../language/languageChoice";
import { APP_LANGUAGES, type LanguageChoice } from "../language/languages";
import { restartApp } from "../language/restartApp";
import { t } from "../language/translate";
import { ChoiceRow } from "../ui/ChoiceRow";

const OPTIONS: ReadonlyArray<{ readonly id: LanguageChoice; readonly label: string }> = [
  { id: "phone", label: t("Same as phone") },
  // Each by its own name, so a person who cannot read the current one finds theirs.
  ...APP_LANGUAGES.map(({ code, name }) => ({ id: code, label: name })),
];

export function LanguageRow() {
  const [choice, setChoice] = useState(loadLanguageChoice);

  function change(next: LanguageChoice): void {
    if (!saveLanguageChoice(next)) {
      Alert.alert(t("Language not changed"), t("The phone could not keep this choice."));
      return;
    }
    setChoice(next);
    void restartApp();
  }

  function ask(next: LanguageChoice): void {
    if (next === choice) return;
    // A browser has no system alert to ask with, and nothing to lock again.
    if (Platform.OS === "web") return change(next);
    Alert.alert(
      t("Change language?"),
      t("Octant starts again to change it. Unsent words are kept as drafts."),
      [
        { text: t("Cancel"), style: "cancel" },
        { text: t("Change"), onPress: () => change(next) },
      ],
    );
  }

  return (
    <ChoiceRow
      label={t("Language")}
      onSelect={ask}
      options={OPTIONS}
      selected={choice}
      testID="mobile-general-language"
      title={t("Language")}
    />
  );
}
