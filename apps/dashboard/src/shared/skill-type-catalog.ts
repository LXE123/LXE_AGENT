import { createContext } from "react";
import type { DesktopCloudState } from "@lxe/desktop-protocol";

export const SkillTypeCatalogContext = createContext<DesktopCloudState["skill_type_catalog"]>(undefined);
