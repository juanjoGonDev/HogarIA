import { SimpleChange } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RecipeCookingViewComponent } from './recipe-cooking-view.component';
import { ConfirmService } from '../../core/services/confirm.service';
import { I18nService } from '../../core/services/i18n.service';
import { ToastService } from '../../core/services/toast.service';
import { TimerComponent } from '../../shared/components/ui/timer/timer.component';
import type { Recipe } from '../../shared/models/recipe.model';
import type { RecipeInstructionStep } from '../../shared/models/recipe-instructions';

describe('RecipeCookingViewComponent', () => {
  let component: RecipeCookingViewComponent;
  let confirmService: jasmine.SpyObj<ConfirmService>;
  let i18nService: jasmine.SpyObj<I18nService>;
  let toastService: jasmine.SpyObj<ToastService>;

  const recipe = {
    id: 'recipe-synthetic',
    name: 'Receta sintética',
    totalTime: 30,
    servings: 2,
    ingredients: [{ name: 'Arroz', quantity: 200, unit: 'g', isOptional: false }]
  } as Recipe;
  const steps: RecipeInstructionStep[] = [
    {
      stepNumber: 1,
      instruction: 'Enjuagar.',
      timerRequired: true,
      timerDuration: 1
    },
    { stepNumber: 2, instruction: 'Servir.' }
  ];

  beforeEach(() => {
    confirmService = jasmine.createSpyObj<ConfirmService>('ConfirmService', ['confirm']);
    confirmService.confirm.and.resolveTo(false);
    i18nService = jasmine.createSpyObj<I18nService>('I18nService', ['t']);
    i18nService.t.and.callFake((key) => key);
    toastService = jasmine.createSpyObj<ToastService>('ToastService', ['info']);
    TestBed.configureTestingModule({
      providers: [
        { provide: ConfirmService, useValue: confirmService },
        { provide: I18nService, useValue: i18nService },
        { provide: ToastService, useValue: toastService }
      ]
    });
    component = TestBed.runInInjectionContext(() => new RecipeCookingViewComponent());
    component.recipe = recipe;
    component.steps = steps;
    component.servings = 2;
  });

  it('scales the stored amount locally for the current number of servings', () => {
    expect(component.scaledQuantity(200)).toBe(200);
    component.servings = 1;
    expect(component.scaledQuantity(200)).toBe(100);
    component.servings = 3;
    expect(component.scaledQuantity(200)).toBe(300);
    component.servings = 20;
    expect(component.scaledQuantity(200)).toBe(2000);
    component.servings = Number.MAX_SAFE_INTEGER;
    expect(component.scaledQuantity(200)).toBe(900719925474099100);
    expect(recipe.ingredients[0].quantity).toBe(200);
  });

  it('scales a normalized one-serving recipe without mutating its base ingredient', () => {
    const oneServingRecipe = {
      ...recipe,
      servings: 1,
      ingredients: [{ name: 'Arroz', quantity: 80, unit: 'g', isOptional: false }]
    } as Recipe;
    component.recipe = oneServingRecipe;
    component.servings = 4;

    expect(component.scaledQuantity(80)).toBe(320);
    expect(oneServingRecipe.ingredients[0].quantity).toBe(80);
  });

  it('emits safe positive integer servings and ignores invalid adjustments', () => {
    const changes: number[] = [];
    component.servingsChange.subscribe((servings) => changes.push(servings));

    component.adjustServings(1);
    component.servings = 1;
    component.adjustServings(-1);
    component.servings = Number.MAX_SAFE_INTEGER;
    component.adjustServings(1);

    expect(changes).toEqual([3]);
  });

  it('accepts safe integer servings and restores empty, fractional and unsafe values', () => {
    const changes: number[] = [];
    component.servingsChange.subscribe((servings) => changes.push(servings));
    const inputs = ['1', '2', '20', String(Number.MAX_SAFE_INTEGER)].map(
      (value) => ({ value }) as HTMLInputElement
    );
    const invalidInputs = ['', '2.5', '-1', String(Number.MAX_SAFE_INTEGER + 1)].map(
      (value) => ({ value }) as HTMLInputElement
    );

    for (const input of inputs) {
      component.setServingsFromInput({ target: input } as unknown as Event);
    }
    for (const input of invalidInputs) {
      component.setServingsFromInput({ target: input } as unknown as Event);
    }

    expect(changes).toEqual([1, 2, 20, Number.MAX_SAFE_INTEGER]);
    expect(invalidInputs.map((input) => input.value)).toEqual(['2', '2', '2', '2']);
  });

  it('tracks completed checklist steps immutably and reports progress', () => {
    const checkbox = (checked: boolean) => ({ target: { checked } }) as unknown as Event;

    expect(component.isStepComplete(0)).toBeFalse();
    component.setStepComplete(0, checkbox(true));
    expect(component.isStepComplete(0)).toBeTrue();
    expect(component.completionPercent()).toBe(50);
    component.setStepComplete(0, checkbox(false));
    expect(component.isStepComplete(0)).toBeFalse();
    component.steps = [];
    expect(component.completionPercent()).toBe(0);
  });

  it('resets step-bound cooking state when the selected instruction level changes', () => {
    const checkbox = (checked: boolean) => ({ target: { checked } }) as unknown as Event;
    component.focusStep(1);
    component.setStepComplete(0, checkbox(true));
    component.onTimerStart(0, steps[0]);
    component.onTimerComplete(0, steps[0]);

    const previousSteps = component.steps;
    const expertSteps = [
      { stepNumber: 1, instruction: 'Templar y detener.', timerRequired: true, timerDuration: 2 }
    ];
    component.steps = expertSteps;
    component.ngOnChanges({ steps: new SimpleChange(previousSteps, expertSteps, false) });

    expect(component.focusedStepIndex()).toBe(0);
    expect(component.completedSteps()).toEqual(new Set<number>());
    expect(component.timerProgress()).toEqual({});
    expect(component.completedTimerStep()).toBeNull();
  });

  it('bounds step navigation and toggles the mobile ingredient disclosure', () => {
    component.focusStep(1);
    expect(component.focusedStepIndex()).toBe(1);
    component.focusStep(-1);
    component.focusStep(2);
    expect(component.focusedStepIndex()).toBe(1);

    expect(component.mobileIngredientsExpanded()).toBeFalse();
    component.toggleMobileIngredients();
    expect(component.mobileIngredientsExpanded()).toBeTrue();
    component.toggleMobileIngredients();
    expect(component.mobileIngredientsExpanded()).toBeFalse();
  });

  it('ignores unrelated tab keys and uses ArrowLeft to return to the step panel', () => {
    const tabList = document.createElement('div');
    const stepsTab = document.createElement('button');
    stepsTab.dataset['test'] = 'cooking-tab-steps';
    tabList.append(stepsTab);
    document.body.append(tabList);
    component.selectMobilePanel('timers');
    const ignoredEvent = {
      key: 'Enter',
      currentTarget: tabList,
      preventDefault: jasmine.createSpy('preventDefault')
    } as unknown as KeyboardEvent;

    component.onMobileTabKeydown(ignoredEvent);
    expect(component.mobilePanel()).toBe('timers');
    expect(ignoredEvent.preventDefault).not.toHaveBeenCalled();

    const leftEvent = {
      key: 'ArrowLeft',
      currentTarget: tabList,
      preventDefault: jasmine.createSpy('preventDefault')
    } as unknown as KeyboardEvent;
    component.onMobileTabKeydown(leftEvent);

    expect(component.mobilePanel()).toBe('steps');
    expect(leftEvent.preventDefault).toHaveBeenCalledOnceWith();
    expect(document.activeElement).toBe(stepsTab);
    tabList.remove();
  });

  it('tracks failed video fallbacks per recipe step and clears only the retried clip', () => {
    const firstVideoStep = { ...steps[0], videoId: 'video-a' };
    const secondVideoStep = { ...steps[1], videoId: 'video-b' };
    component.steps = [firstVideoStep, secondVideoStep];

    component.onStepVideoUnavailable(firstVideoStep);

    expect(component.isStepVideoFailed(firstVideoStep)).toBeTrue();
    expect(component.isStepVideoFailed(secondVideoStep)).toBeFalse();

    component.retryStepVideo(firstVideoStep);

    expect(component.isStepVideoFailed(firstVideoStep)).toBeFalse();
    expect(component.isStepVideoFailed(secondVideoStep)).toBeFalse();
  });

  it('ignores video failure callbacks for steps without a clip', () => {
    component.onStepVideoUnavailable(steps[0]);
    component.retryStepVideo(steps[0]);

    expect(component.isStepVideoFailed(steps[0])).toBeFalse();
  });

  it('tracks active, paused, reset and completed timers for hidden mobile steps', () => {
    const firstStep = steps[0];
    expect(component.timerDurationSeconds(firstStep)).toBe(60);
    expect(component.timerDurationSeconds(steps[1])).toBe(0);
    expect(component.formatTime(65)).toBe('01:05');

    component.onTimerStart(0, firstStep);
    component.onTimerTick(0, 45);
    expect(component.activeRecipeTimers()).toEqual([
      {
        index: 0,
        stepNumber: 1,
        instruction: 'Enjuagar.',
        currentTime: 45
      }
    ]);

    component.onTimerPause(0);
    expect(component.activeRecipeTimers()[0].currentTime).toBe(45);
    component.onTimerStart(0, firstStep);
    expect(component.activeRecipeTimers()[0].currentTime).toBe(45);
    component.onTimerPause(0);
    component.onTimerComplete(0, firstStep);
    expect(component.completedTimerStep()).toBe(1);
    expect(component.activeRecipeTimers()).toEqual([]);

    component.onTimerStart(0, firstStep);
    component.onTimerReset(0, firstStep);
    expect(component.activeRecipeTimers()).toEqual([]);
    expect(component.completedTimerStep()).toBeNull();
  });

  it('keeps each active timer row keyed to its recipe step across ticks', () => {
    const before = {
      index: 1,
      stepNumber: 2,
      instruction: 'Hervir el caldo.',
      currentTime: 60
    };
    const after = { ...before, currentTime: 59 };

    expect(component.trackActiveRecipeTimer(0, before)).toBe(1);
    expect(component.trackActiveRecipeTimer(0, after)).toBe(1);
  });

  it('adds unlimited named manual timers with independently validated durations', () => {
    for (let index = 0; index < 25; index += 1) {
      component.manualTimerName = `Temporizador ${index + 1}`;
      component.manualTimerMinutes = index;
      component.manualTimerSeconds = Math.max(1, index);
      expect(component.addManualTimer()).toBeTrue();
    }

    expect(component.manualTimers().length).toBe(25);
    expect(new Set(component.manualTimers().map((timer) => timer.id)).size).toBe(25);
    expect(component.manualTimers()[0]).toEqual(
      jasmine.objectContaining({ name: 'Temporizador 1', durationSeconds: 1 })
    );
    expect(component.manualTimers()[1]).toEqual(
      jasmine.objectContaining({ name: 'Temporizador 2', durationSeconds: 61 })
    );
  });

  it('clears session-only manual timers when the selected recipe changes', () => {
    component.manualTimerName = 'Reposo';
    component.manualTimerMinutes = 2;
    component.manualTimerSeconds = 0;
    component.addManualTimer();
    const previousTimerId = component.manualTimers()[0].id;
    component.selectMobilePanel('timers');
    component.toggleManualTimerForm(true);
    const nextRecipe = { ...recipe, id: 'another-recipe' } as Recipe;

    component.ngOnChanges({
      recipe: new SimpleChange(recipe, nextRecipe, false),
      steps: new SimpleChange(steps, steps, false)
    });

    expect(component.manualTimers()).toEqual([]);
    expect(component.mobilePanel()).toBe('steps');
    expect(component.showManualTimerForm()).toBeFalse();
    expect(component.manualTimerError()).toBeNull();

    component.manualTimerName = 'Nuevo reposo';
    component.addManualTimer();
    expect(component.manualTimers()[0].id).toBeGreaterThan(previousTimerId);
  });

  it('rejects empty names, zero duration and invalid minutes/seconds without adding timers', () => {
    component.manualTimerName = '   ';
    expect(component.addManualTimer()).toBeFalse();
    expect(component.manualTimerError()).toBe('recipes.cooking.timer_name_required');

    component.manualTimerName = 'Reposo';
    component.manualTimerMinutes = 0;
    component.manualTimerSeconds = 0;
    expect(component.addManualTimer()).toBeFalse();
    expect(component.manualTimerError()).toBe('recipes.cooking.timer_duration_invalid');

    component.manualTimerSeconds = 60;
    expect(component.addManualTimer()).toBeFalse();
    expect(component.manualTimers()).toEqual([]);

    component.manualTimerName = 'x'.repeat(81);
    component.manualTimerSeconds = 10;
    expect(component.addManualTimer()).toBeFalse();
    expect(component.manualTimerError()).toBe('recipes.cooking.timer_name_too_long');
  });

  it('deletes only after confirmation and leaves the selected timer when cancelled', async () => {
    component.manualTimerName = 'Reposo';
    component.manualTimerMinutes = 2;
    component.manualTimerSeconds = 0;
    component.addManualTimer();
    component.manualTimerName = 'Hervor';
    component.manualTimerMinutes = 1;
    component.manualTimerSeconds = 0;
    component.addManualTimer();
    const [timer, otherTimer] = component.manualTimers();

    confirmService.confirm.and.resolveTo(false);
    await component.deleteManualTimer(timer);
    expect(component.manualTimers()).toEqual([timer, otherTimer]);

    confirmService.confirm.and.resolveTo(true);
    await component.deleteManualTimer(timer);
    expect(component.manualTimers()).toEqual([otherTimer]);
  });

  it('requires confirmation before pausing and does not pause after cancellation', async () => {
    const timer = new TimerComponent();
    timer.state = 'running';
    spyOn(timer, 'pause');

    confirmService.confirm.and.resolveTo(false);
    await component.confirmTimerPause(timer, 'Salsa');
    expect(timer.pause).not.toHaveBeenCalled();

    confirmService.confirm.and.resolveTo(true);
    await component.confirmTimerPause(timer, 'Salsa');
    expect(timer.pause).toHaveBeenCalledTimes(1);
  });

  it('uses the localized step label in the pause confirmation', async () => {
    const timer = new TimerComponent();
    timer.state = 'running';
    i18nService.t.and.callFake((key, params) => {
      if (key === 'recipes.timer_paso') return `Temporizador del paso ${params?.['n']}`;
      if (key === 'recipes.cooking.pause_timer_title') return `¿Pausar ${params?.['name']}?`;
      return key;
    });

    await component.confirmStepTimerPause(timer, steps[0]);

    expect(confirmService.confirm).toHaveBeenCalledWith(
      jasmine.objectContaining({ title: '¿Pausar Temporizador del paso 1?' })
    );
  });

  it('switches between the cooking step and timer panels', () => {
    expect(component.mobilePanel()).toBe('steps');
    component.selectMobilePanel('timers');
    expect(component.mobilePanel()).toBe('timers');
    component.selectMobilePanel('steps');
    expect(component.mobilePanel()).toBe('steps');
  });

  it('always announces timer completion in the app, including when notifications are denied', () => {
    component.notificationPermission.set('denied');
    component.onManualTimerComplete({ id: 7, name: 'Reposo de la masa', durationSeconds: 60 });

    expect(i18nService.t).toHaveBeenCalledWith('recipes.cooking.timer_finished_title');
    expect(i18nService.t).toHaveBeenCalledWith('recipes.cooking.timer_finished_named', {
      name: 'Reposo de la masa'
    });
    expect(toastService.info).toHaveBeenCalledOnceWith(
      'recipes.cooking.timer_finished_title',
      'recipes.cooking.timer_finished_named',
      { duration: 6_000, position: 'top' }
    );
  });

  it('requests browser alerts only from the explicit enable action and handles denial errors', async () => {
    const permissionRequest = spyOn(Notification, 'requestPermission').and.resolveTo('granted');
    component.notificationPermission.set('default');
    await component.enableTimerNotifications();
    expect(permissionRequest).toHaveBeenCalledTimes(1);
    expect(component.notificationPermission()).toBe('granted');

    permissionRequest.and.rejectWith(new Error('permission unavailable'));
    component.notificationPermission.set('default');
    await component.enableTimerNotifications();
    expect(component.notificationPermission()).toBe('denied');
  });

  describe('dirección A · barra del pulgar y píldora', () => {
    it('«Paso listo» marca el paso enfocado y avanza al siguiente', () => {
      component.focusStep(0);
      component.completeFocusedStepAndAdvance();

      expect(component.isStepComplete(0)).toBeTrue();
      expect(component.focusedStepIndex()).toBe(1);
    });

    it('en el último paso lo marca sin salirse de la receta', () => {
      component.focusStep(1);
      component.completeFocusedStepAndAdvance();
      component.completeFocusedStepAndAdvance();

      expect(component.isStepComplete(1)).toBeTrue();
      expect(component.focusedStepIndex()).toBe(1);
      expect(component.completedSteps().size).toBe(1);
    });

    it('no hace nada si la receta no tiene pasos', () => {
      component.steps = [];
      component.completeFocusedStepAndAdvance();

      expect(component.completedSteps().size).toBe(0);
    });

    it('la píldora muestra el temporizador en marcha antes que uno en pausa', () => {
      expect(component.primaryActiveTimer()).toBeNull();

      component.timerProgress.set({
        0: { state: 'paused', currentTime: 50 },
        1: { state: 'running', currentTime: 42 }
      } as never);

      expect(component.primaryActiveTimer()).toEqual(
        jasmine.objectContaining({ index: 1, stepNumber: 2, currentTime: 42 })
      );
      expect(component.formatTime(42)).toBe('00:42');
    });

    it('con solo un temporizador en pausa, la píldora lo muestra igualmente', () => {
      component.timerProgress.set({ 0: { state: 'paused', currentTime: 50 } } as never);

      expect(component.primaryActiveTimer()?.index).toBe(0);
    });
  });
});
