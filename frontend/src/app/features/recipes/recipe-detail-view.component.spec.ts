import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { RecipeDetailViewComponent } from './recipe-detail-view.component';
import { I18nService } from '../../core/services/i18n.service';
import type { Recipe } from '../../shared/models/recipe.model';

describe('RecipeDetailViewComponent · tarjeta de ajustes', () => {
  let fixture: ComponentFixture<RecipeDetailViewComponent>;
  let component: RecipeDetailViewComponent;
  let host: HTMLElement;

  const leveledRecipe = {
    id: 'recipe-synthetic',
    name: 'Receta sintética',
    description: 'Descripción sintética.',
    difficulty: 'easy',
    totalTime: 30,
    servings: 2,
    utensils: [],
    ingredients: [{ name: 'Arroz', quantity: 200, unit: 'g', isOptional: false }],
    steps: [{ stepNumber: 1, instruction: 'Cocer.' }],
    instructionsByLevel: {
      basic: [{ stepNumber: 1, instruction: 'Cocer despacio.' }],
      intermediate: [{ stepNumber: 1, instruction: 'Cocer.' }],
      expert: [{ stepNumber: 1, instruction: 'Cocción.' }]
    }
  } as unknown as Recipe;

  const render = (recipe: Recipe = leveledRecipe): void => {
    fixture = TestBed.createComponent(RecipeDetailViewComponent);
    component = fixture.componentInstance;
    component.recipe = recipe;
    component.servings = 2;
    component.steps = [{ stepNumber: 1, instruction: 'Cocer.' }];
    fixture.detectChanges();
    host = fixture.nativeElement as HTMLElement;
  };

  beforeEach(() => {
    const i18n = jasmine.createSpyObj<I18nService>('I18nService', ['t', 'changeTick']);
    i18n.t.and.callFake((key: string) => key);
    TestBed.configureTestingModule({
      imports: [RecipeDetailViewComponent],
      providers: [{ provide: I18nService, useValue: i18n }]
    });
  });

  it('agrupa raciones y nivel en una tarjeta antes de los tabs', () => {
    render();
    const controls = host.querySelector('[data-test="recipe-detail-controls"]');
    const tabs = host.querySelector('[data-test="recipe-detail-tabs"]');

    expect(controls).not.toBeNull();
    expect(controls?.querySelector('[data-test="recipe-serving-count"]')).not.toBeNull();
    expect(controls?.querySelector('[data-test="recipe-detail-level"]')).not.toBeNull();
    expect(
      controls!.compareDocumentPosition(tabs!) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(host.querySelectorAll('[data-test="recipe-serving-count"]').length).toBe(1);
    expect(host.querySelectorAll('[data-test="recipe-detail-level"]').length).toBe(1);
  });

  it('mantiene el nivel accesible fuera del tab de preparación', () => {
    render();
    component.detailSection = 'ingredients';
    fixture.detectChanges();

    const level = host.querySelector<HTMLElement>('[data-test="recipe-detail-level"]');
    expect(level?.closest('[hidden]')).toBeNull();
    expect(level?.getAttribute('aria-label')).toBe('recipes.detalle');
  });

  it('ajusta las raciones con el stepper sin bajar de 1', () => {
    render();
    const emitted: Array<number | string> = [];
    component.servingsChanged.subscribe((value) => emitted.push(value));

    component.adjustServings(1);
    component.adjustServings(-1);
    component.servings = 1;
    component.adjustServings(-1);
    component.servings = 'abc' as unknown as number;
    component.adjustServings(1);

    expect(emitted).toEqual([3, 1, 1, 2]);
  });

  it('deshabilita «quitar» en una ración y da nombre accesible a ambos botones', () => {
    render();
    component.servings = 1;
    fixture.detectChanges();

    const decrease = host.querySelector<HTMLButtonElement>(
      '[data-test="recipe-servings-decrease"] button'
    );
    const increase = host.querySelector<HTMLButtonElement>(
      '[data-test="recipe-servings-increase"] button'
    );
    expect(decrease?.disabled).toBeTrue();
    expect(decrease?.textContent).toContain('recipes.detail.servings_decrease');
    expect(increase?.disabled).toBeFalse();
    expect(increase?.textContent).toContain('recipes.detail.servings_increase');
  });

  it('oculta el selector de nivel si la receta no tiene instrucciones por nivel', () => {
    render({ ...leveledRecipe, instructionsByLevel: undefined } as unknown as Recipe);

    expect(host.querySelector('[data-test="recipe-detail-controls"]')).not.toBeNull();
    expect(host.querySelector('[data-test="recipe-detail-level"]')).toBeNull();
  });

  it('no pinta la tarjeta si no hay raciones ni niveles que ajustar', () => {
    fixture = TestBed.createComponent(RecipeDetailViewComponent);
    component = fixture.componentInstance;
    component.recipe = { ...leveledRecipe, instructionsByLevel: undefined } as unknown as Recipe;
    component.showServingsControl = false;
    fixture.detectChanges();

    expect(
      (fixture.nativeElement as HTMLElement).querySelector('[data-test="recipe-detail-controls"]')
    ).toBeNull();
  });

  describe('edición en línea', () => {
    const NL = String.fromCharCode(10);
    const clone = (): Recipe => JSON.parse(JSON.stringify(leveledRecipe)) as Recipe;

    const renderEditing = (recipe: Recipe, section: 'ingredients' | 'preparation' | 'info') => {
      fixture = TestBed.createComponent(RecipeDetailViewComponent);
      component = fixture.componentInstance;
      component.recipe = recipe;
      component.canEdit = true;
      component.inlineEditing = true;
      component.detailSection = section as never;
      component.steps = recipe.instructionsByLevel?.intermediate ?? recipe.steps ?? [];
      fixture.detectChanges();
      host = fixture.nativeElement as HTMLElement;
    };

    it('pinta los formularios de edición de cada tab sin errores', () => {
      for (const section of ['ingredients', 'preparation', 'info'] as const) {
        renderEditing(clone(), section);
        expect(host.textContent?.length ?? 0).toBeGreaterThan(0);
      }
    });

    it('añade, quita y escala ingredientes y sustitutos', () => {
      render(clone());
      component.addIngredient();
      expect(component.recipe.ingredients.length).toBe(2);
      component.removeIngredient(1);
      expect(component.recipe.ingredients.length).toBe(1);

      const ingredient = component.recipe.ingredients[0];
      component.updateSubstitutes(ingredient, ' arroz bomba , , quinoa ');
      expect(ingredient.substitutes).toEqual(['arroz bomba', 'quinoa']);

      component.setMeasurementUnit(ingredient, 'kg');
      expect(ingredient.unit).toBe('kg');
      component.setMeasurementUnit(ingredient, 'puñado');
      component.setMeasurementUnit(ingredient, null);
      expect(ingredient.unit).toBe('kg');

      component.servings = 4;
      expect(component.scaledIngredientQuantity(200)).toBe(400);
    });

    it('añade y quita pasos del nivel activo y renumera', () => {
      render(clone());
      component.detailLevel = 'intermediate';
      component.addStep();
      component.addStep();
      expect(component.steps.map((step) => step.stepNumber)).toEqual([1, 2, 3]);
      component.removeStep(0);
      expect(component.steps.map((step) => step.stepNumber)).toEqual([1, 2]);
      expect(component.recipe.instructionsByLevel!.intermediate.length).toBe(2);
    });

    it('sin niveles edita la lista de pasos simple', () => {
      const recipe = clone();
      delete (recipe as Partial<Recipe>).instructionsByLevel;
      delete (recipe as Partial<Recipe>).steps;
      render(recipe);
      component.addStep();
      expect(component.recipe.steps?.length).toBe(1);
    });

    it('temperatura, dificultad, listas y guía', () => {
      render(clone());
      const step = component.steps[0];
      component.setTemperatureUnit(step, 'F');
      expect(step.temperature).toBeUndefined();
      component.setStepTemperature(step, 180);
      expect(step.temperature).toEqual({ value: 180, unit: 'C' });
      component.setStepTemperature(step, Number.NaN);
      expect(step.temperature?.value).toBe(0);
      component.setTemperatureUnit(step, 'F');
      component.setTemperatureUnit(step, 'K');
      expect(step.temperature?.unit).toBe('F');

      component.setDifficulty('hard');
      component.setDifficulty('imposible');
      component.setDifficulty(null);
      expect(component.recipe.difficulty).toBe('hard');
      expect(component.difficultyOptions.map((option) => option.value)).toEqual([
        'easy',
        'medium',
        'hard'
      ]);

      component.setRecipeList('utensils', 'Olla' + NL + NL + ' Cuchara ');
      expect(component.recipe.utensils).toEqual(['Olla', 'Cuchara']);
      component.setGuidanceList('appliances', 'Horno' + NL + 'Batidora');
      expect(component.recipe.guidance?.appliances).toEqual(['Horno', 'Batidora']);
      component.updateBatchCookingWarning('  ');
      expect(component.recipe.guidance?.batchCookingWarning).toBeNull();
      component.updateBatchCookingWarning('No congelar');
      expect(component.recipe.guidance?.batchCookingWarning).toBe('No congelar');
    });

    it('conservación, nutrición y calorías', () => {
      render(clone());
      component.addStorage();
      expect(component.recipe.storage).toEqual({
        method: '',
        duration: '',
        freezingPossible: false
      });
      component.setRecipeCalories(300);
      expect(component.recipe.calories).toBe(300);
      component.addNutrition();
      expect(component.recipe.nutrition?.calories).toBe(300);
      component.setRecipeCalories(Number.NaN);
      expect(component.recipe.nutrition?.calories).toBe(0);
    });

    it('cambiar de nivel pliega los pasos y reemite el evento de teclado', () => {
      render(clone());
      const levels: string[] = [];
      component.detailLevelChanged.subscribe((level) => levels.push(level));
      component.showAllPreparationSteps = true;
      component.selectDetailLevel('expert');
      expect(component.showAllPreparationSteps).toBeFalse();
      expect(levels).toEqual(['expert']);
      expect(component.detailLevelLabel('basic')).toContain('recipes');

      const keys: number[] = [];
      component.detailTabKeydown.subscribe(({ index }) => keys.push(index));
      component.handleDetailTabKeydown(new KeyboardEvent('keydown', { key: 'ArrowRight' }), 1);
      expect(keys).toEqual([1]);
    });
  });
});
