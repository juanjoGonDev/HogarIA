import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { TasteProfileService } from '../../core/services/taste-profile.service';
import { ToastService } from '../../core/services/toast.service';
import { resolveMealPlan, resolveMealTimes } from '../../core/meal-times';
import { DEFAULT_HOME_PROFILE } from '../../shared/models/home-profile';
import { emptyTasteProfile } from '../../shared/models/taste-profile';
import { PreferencesComponent } from './preferences.component';

describe('PreferencesComponent', () => {
  it('offers a retry instead of an empty form that would erase the profile', async () => {
    const taste = jasmine.createSpyObj<TasteProfileService>(
      'TasteProfileService',
      ['load', 'save'],
      {
        mealTimes: signal(resolveMealTimes(null)),
        mealPlan: signal(resolveMealPlan(null)),
        isLoading: signal(false),
        hasProfile: signal(false) as unknown as TasteProfileService['hasProfile']
      }
    );
    taste.load.and.returnValue(throwError(() => new Error('offline')));
    await TestBed.configureTestingModule({
      imports: [PreferencesComponent],
      providers: [
        provideRouter([]),
        { provide: TasteProfileService, useValue: taste },
        { provide: ToastService, useValue: jasmine.createSpyObj('ToastService', ['error']) }
      ]
    }).compileComponents();
    const fixture = TestBed.createComponent(PreferencesComponent);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('[role="alert"]')).not.toBeNull();
    expect(element.querySelector('[data-form-bar]')).toBeNull();

    taste.load.and.returnValue(
      of({
        taste: { ...emptyTasteProfile(), allergies: ['cacahuete'] },
        onboarding: { status: 'done', completedAt: null },
        profile: DEFAULT_HOME_PROFILE
      })
    );
    element.querySelector<HTMLButtonElement>('[data-test="load-retry"] button')?.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.taste.allergies).toEqual(['cacahuete']);
    expect(element.querySelector('[data-form-bar]')).not.toBeNull();
  });
});
