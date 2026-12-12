import { type PartEntry } from "@meshsdk/core";
import { registerWithdrawalScript } from "@contracts-library/meshjs";

import { tranchePublishScript } from "./scripts.js";

export function registerTrancheParts(gapMs: number): PartEntry[] {
  return [registerWithdrawalScript(tranchePublishScript(gapMs))];
}
