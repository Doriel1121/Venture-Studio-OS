import { agents } from "./agents";
import { auth } from "./auth";
import { approvals } from "./approvals";
import { command } from "./command";
import { common } from "./common";
import { governance } from "./governance";
import { intake } from "./intake";
import { memory } from "./memory";
import { palette } from "./palette";
import { runs } from "./runs";
import { settings } from "./settings";
import { ventures } from "./ventures";

/** Every namespace. `common` keys are addressed bare ("nav.command"); others as "ns:key" ("approvals:title"). */
export const NAMESPACES = { common, command, ventures, runs, approvals, agents, memory, settings, palette, auth, governance, intake };
export type Namespaces = typeof NAMESPACES;
