import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { HouseholdService } from '../../core/services/household.service';
import { PantryService } from '../../core/services/pantry.service';
import type { CaducidadRow } from '../../shared/models/caducidades.model';
import { CaducidadesComponent } from './caducidades.component';

const row = (name: string, daysLeft: number | null, shelfSource: string | null) =>
  ({
    id: name,
    name,
    quantity: 1,
    unit: 'ud',
    vence: null,
    daysLeft,
    shelfSource,
    cadaDias: null,
    unidadesPorCompra: null,
    duraDias: null
  }) as unknown as CaducidadRow;

describe('CaducidadesComponent filters', () => {
  const rows = signal<CaducidadRow[]>([]);

  function setup() {
    rows.set([
      row('Yogur', -1, 'fecha'),
      row('Leche', 7, 'fecha'),
      row('Pan', 0, 'ia'),
      row('Arroz', 30, 'catalogo'),
      row('Quinoa', null, null)
    ]);
    TestBed.configureTestingModule({
      imports: [CaducidadesComponent],
      providers: [
        provideRouter([]),
        {
          provide: HouseholdService,
          useValue: { contextRevision: signal(0), switchingHousehold: signal(false) }
        },
        {
          provide: PantryService,
          useValue: {
            caducidades: rows,
            cargandoCaducidades: signal(false),
            caducidadesError: signal(false),
            loadCaducidades: jasmine.createSpy('loadCaducidades')
          }
        }
      ]
    });
    const fixture = TestBed.createComponent(CaducidadesComponent);
    fixture.detectChanges();
    const chip = (id: string) =>
      fixture.nativeElement.querySelector(`[data-test="cad-filtro-${id}"]`) as HTMLButtonElement;
    const press = (id: string) => {
      chip(id).click();
      fixture.detectChanges();
      return fixture.componentInstance.filas().map(({ name }) => name);
    };
    return { fixture, chip, press };
  }

  it('leaves in the table and the chart only what the pressed counter counts', () => {
    const { fixture, chip, press } = setup();
    expect(press('caducados')).toEqual(['Yogur']);
    expect(chip('caducados').getAttribute('aria-pressed')).toBe('true');
    expect(fixture.componentInstance.barras().barras.map(({ nombre }) => nombre)).toEqual([
      'Yogur'
    ]);
    expect(press('semana')).toEqual(['Pan', 'Leche']);
    expect(press('estimadas')).toEqual(['Pan', 'Arroz']);
    expect(press('sinFecha')).toEqual(['Quinoa']);
    expect(fixture.componentInstance.resumen().caducados).toBe(1);
    expect(press('sinFecha').length).toBe(5);
    expect(chip('sinFecha').getAttribute('aria-pressed')).toBe('false');
  });

  it('shows everything again when the active counter drops to zero', () => {
    const { fixture, chip, press } = setup();
    press('caducados');
    rows.update((all) => all.slice(1));
    fixture.detectChanges();
    expect(chip('caducados').disabled).toBeTrue();
    expect(fixture.componentInstance.filas().length).toBe(4);
  });
});
