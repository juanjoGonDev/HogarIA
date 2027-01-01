import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { HouseholdService } from '../services/household.service';
import { PantryService } from '../services/pantry.service';
import { ReceiptsService } from '../services/receipts.service';
import { RecipeService } from '../services/recipe.service';
import { onHouseholdContextChange } from './household-context';

describe('onHouseholdContextChange', () => {
  const contextRevision = signal(0);
  const switchingHousehold = signal(false);

  beforeEach(() => {
    contextRevision.set(0);
    switchingHousehold.set(false);
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [
        {
          provide: HouseholdService,
          useValue: { contextRevision, switchingHousehold, activeHouseholdId: () => null }
        }
      ]
    });
  });

  it('runs once per change and waits for the switch to finish', () => {
    const run = jasmine.createSpy('run');
    TestBed.runInInjectionContext(() => onHouseholdContextChange(run));
    TestBed.flushEffects();
    expect(run).not.toHaveBeenCalled();

    switchingHousehold.set(true);
    contextRevision.set(1);
    TestBed.flushEffects();
    expect(run).not.toHaveBeenCalled();

    switchingHousehold.set(false);
    TestBed.flushEffects();
    TestBed.flushEffects();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('empties inventory, recipes and receipts of the previous home or account', () => {
    const http = TestBed.inject(HttpTestingController);
    const pantry = TestBed.inject(PantryService);
    const recipes = TestBed.inject(RecipeService);
    const receipts = TestBed.inject(ReceiptsService);
    TestBed.flushEffects();
    pantry.loadIngredients();
    http
      .expectOne('/api/pantry/ingredients')
      .flush({ data: { ingredients: [{ id: 'milk' }], total: 1 } });
    recipes.loadRecipes();
    http.expectOne('/api/recipes').flush({ data: { recipes: [{ id: 'soup' }], total: 1 } });
    receipts.loadReceipts();
    http
      .expectOne((request) => request.url.startsWith('/api/receipts?scope=active'))
      .flush({ data: [{ id: 'ticket' }] });
    expect(pantry.ingredients()).toHaveSize(1);
    expect(recipes.recipes()).toHaveSize(1);
    expect(receipts.receipts()).toHaveSize(1);

    contextRevision.set(1);
    TestBed.flushEffects();
    expect(pantry.ingredients()).toEqual([]);
    expect(recipes.recipes()).toEqual([]);
    expect(recipes.total()).toBe(0);
    expect(receipts.receipts()).toEqual([]);
  });
});
