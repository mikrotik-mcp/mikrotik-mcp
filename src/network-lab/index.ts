import type { Lab } from "./model";
import { tunnel } from "./tunnel";
import { history } from "./history";
import { replay } from "./replay";
import { operations } from "./operations";
import { budget } from "./budget";
import { adaptive } from "./adaptive";
import { alerts } from "./alerts";
import { vpn } from "./vpn";
import { claims } from "./claims";
import { experience } from "./experience";
import { matrix } from "./matrix";
import { dependencies } from "./dependencies";
import { impact } from "./impact";
import { decision } from "./decision";
import { doctor } from "./doctor";
import { quality } from "./quality";
import { cost } from "./cost";
import { playbook } from "./playbook";
import { identity } from "./identity";
import { twin } from "./twin";
import { director } from "./director";
import { experiments } from "./experiments";
export const labs: Lab[] = [
  tunnel,
  history,
  replay,
  operations,
  budget,
  adaptive,
  alerts,
  vpn,
  claims,
  experience,
  matrix,
  dependencies,
  impact,
  decision,
  doctor,
  quality,
  cost,
  playbook,
  identity,
  twin,
  director,
  experiments,
];
