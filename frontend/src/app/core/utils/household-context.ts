import { effect, inject, untracked } from '@angular/core';
import { HouseholdService } from '../services/household.service';

/** Runs once each time the home or the account changes, when the switch has finished. */
export function onHouseholdContextChange(run: () => void): void {
  const household = inject(HouseholdService);
  let shownRevision = household.contextRevision();
  effect(() => {
    const revision = household.contextRevision();
    if (household.switchingHousehold() || revision === shownRevision) return;
    shownRevision = revision;
    untracked(run);
  });
}
