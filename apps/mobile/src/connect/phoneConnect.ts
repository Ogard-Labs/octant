import Constants from "expo-constants";
import { Platform } from "react-native";
import { ConnectDevice } from "@octant/client-runtime/connect-device";
import { connectNameFrom } from "@octant/domain/octant-connect-policy";
import { createExpoSecureStringStorage } from "../hosts/expoSecureStorage";
import { mobileRemoteFetch } from "../runtime/mobileRemoteFetch";

/** One for the app: it outlives the lock, which closes every screen while the person reads their mail. */
let phone: ConnectDevice | undefined;

/** This phone's own sign-in to Octant Connect, its key in the phone's protected storage. */
export function phoneConnect(): ConnectDevice {
  phone ??= new ConnectDevice({
    storage: createExpoSecureStringStorage(),
    fetch: mobileRemoteFetch,
    // iOS answers "iPhone" for every one; Android answers the model.
    name: () => connectNameFrom(Constants.deviceName ?? "", "Phone"),
    platform: Platform.OS === "ios" ? "ios" : Platform.OS === "android" ? "android" : "browser",
  });
  return phone;
}

/**
 * A provider's sign-in is not offered on iPhone or iPad: App Review asks for an
 * alternative beside a third party's that Connect does not have.
 */
export const PHONE_OFFERS_PROVIDER = Platform.OS !== "ios";
