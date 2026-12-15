import { createContext } from "react";

export const PrepareShutdownContext = createContext<(() => void) | undefined>(undefined);
