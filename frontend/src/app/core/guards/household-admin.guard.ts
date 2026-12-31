import { inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { map } from 'rxjs';
import { HouseholdService } from '../services/household.service';

/** Mirrors the server: only an administrator of the active household may open the route. */
export const householdAdminGuard: CanActivateFn = () => {
  const household = inject(HouseholdService);
  const router = inject(Router);

  return household.loadMemberships().pipe(
    map((memberships) => {
      const active = memberships.find(({ id }) => id === household.activeHouseholdId());
      return active?.role === 'admin' || router.parseUrl('/dashboard');
    })
  );
};
