import { effect, inject, untracked } from '@angular/core';
import { AssistantChangesService } from '../services/assistant-changes.service';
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

/** For open pages: runs when the home changes and when the assistant has saved something. */
export function onPageDataChange(run: () => void): void {
  onHouseholdContextChange(run);
  const changes = inject(AssistantChangesService);
  let shownRevision = changes.revision();
  effect(() => {
    const revision = changes.revision();
    if (revision === shownRevision) return;
    shownRevision = revision;
    untracked(run);
  });
}
