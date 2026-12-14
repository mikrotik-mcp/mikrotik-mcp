import type { Lab } from "./model";
import { tunnel } from "./tunnel";
import { history } from "./history";
import { replay } from "./replay";
export const labs: Lab[] = [tunnel, history, replay];
