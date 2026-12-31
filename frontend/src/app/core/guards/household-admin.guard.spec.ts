import { TestBed } from '@angular/core/testing';
import {
  provideRouter,
  type ActivatedRouteSnapshot,
  type RouterStateSnapshot,
  type UrlTree
} from '@angular/router';
import { firstValueFrom, of, type Observable } from 'rxjs';
import { HouseholdService } from '../services/household.service';
import { householdAdminGuard } from './household-admin.guard';

describe('householdAdminGuard', () => {
  async function open(role: string, active: string | null): Promise<boolean | string> {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: HouseholdService,
          useValue: {
            activeHouseholdId: () => active,
            loadMemberships: () =>
              of([
                { id: 'casa', role },
                { id: 'otra', role: 'admin' }
              ])
          }
        }
      ]
    });
    const result = TestBed.runInInjectionContext(() =>
      householdAdminGuard({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot)
    );
    const value = await firstValueFrom(result as Observable<boolean | UrlTree>);
    return typeof value === 'boolean' ? value : value.toString();
  }

  it('opens for the administrator of the active home', async () => {
    expect(await open('admin', 'casa')).toBeTrue();
  });

  it('sends away a member who only administers another home', async () => {
    expect(await open('member', 'casa')).toBe('/dashboard');
  });

  it('sends away someone without a home', async () => {
    expect(await open('admin', null)).toBe('/dashboard');
  });
});
