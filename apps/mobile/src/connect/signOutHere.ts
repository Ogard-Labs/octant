import { Alert } from "react-native";
import type { ConnectDevice, ConnectDeviceStatus } from "@octant/client-runtime/connect-device";
import { connectAddressName } from "@octant/client-runtime/connect-words";
import { t } from "../language/translate";

type Connect = Pick<ConnectDevice, "signOut">;
type SignedIn = Pick<NonNullable<ConnectDeviceStatus["signedIn"]>, "address">;

/** Signs this phone out, and says so when the person's computers may not have heard. */
export async function signOutHere(connect: Connect, { address }: SignedIn): Promise<void> {
  // The key is gone from the phone either way.
  if ((await connect.signOut()) === undefined) return;
  Alert.alert(
    t("Signed out on this phone"),
    t`${connectAddressName(address)} could not tell your computers. If one of them still lists this phone in Settings › Computers & devices, take it off there.`,
  );
}

export function askSignOutHere(connect: Connect, signedIn: SignedIn): void {
  Alert.alert(
    t("Sign out of Octant Connect?"),
    t(
      "The computers this phone got through it leave the phone. What you paired with a code stays. If you sign in again, you accept this phone again.",
    ),
    [
      { text: t("Cancel"), style: "cancel" },
      {
        text: t("Sign out"),
        style: "destructive",
        onPress: () => void signOutHere(connect, signedIn),
      },
    ],
  );
}
