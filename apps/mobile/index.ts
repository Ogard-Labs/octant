import "./src/runtime/installCrypto";
import "./src/language/installLanguage";
import { registerRootComponent } from "expo";
import { Platform } from "react-native";
import App from "./src/App";
import { writeOutsideWords } from "./src/language/writeOutsideWords";
import { reclaimVideoClipCache } from "./src/surfaces/videoClipCache";

if (Platform.OS !== "web") reclaimVideoClipCache();

registerRootComponent(App);
void writeOutsideWords();
