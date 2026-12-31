import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/services/i18n.service';
import { dateLocale, formatDay, setDateLocale } from '../../core/time';
import { formatMoney } from '../../shared/models/shopping.model';
import { PriceChartComponent } from './price-chart.component';
import type { SerieTienda } from './precio-chart.util';

describe('PriceChartComponent', () => {
  let fixture: ComponentFixture<PriceChartComponent>;
  let component: PriceChartComponent;
  let previousLocale: string;
  const i18n = {
    changeTick: signal(0),
    t: jasmine.createSpy('t').and.callFake((key: string) => {
      if (key === 'pantry.item_sin_tienda') return 'Sin tienda';
      if (key === 'pantry.item_grafica_aria') return 'Historial de precios';
      return key;
    })
  };

  const serie = (tienda: string | null, puntos: SerieTienda['puntos']): SerieTienda => ({
    tienda,
    unidad: 'kg',
    color: tienda === 'Tienda B' ? '#5C6BC0' : '#4CAF50',
    puntos,
    ultimo: puntos.at(-1)?.minor ?? 0,
    media: puntos.length
      ? Math.round(puntos.reduce((sum, point) => sum + point.minor, 0) / puntos.length)
      : 0,
    observaciones: puntos.length
  });

  beforeEach(async () => {
    previousLocale = dateLocale();
    setDateLocale('es-ES');

    await TestBed.configureTestingModule({
      imports: [PriceChartComponent],
      providers: [{ provide: I18nService, useValue: i18n }]
    }).compileComponents();

    fixture = TestBed.createComponent(PriceChartComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => setDateLocale(previousLocale));

  it('deja el SVG vacío cuando no hay series y no intenta presentar fechas', () => {
    fixture.componentRef.setInput('series', []);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-test="precios-grafica"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('svg')).toBeNull();
    expect(component.geo()).toBeNull();
    expect(component.marcasXVisibles()).toEqual([]);
  });

  const dia = (n: number) => Date.UTC(2026, 0, n, 12);
  const q = <T extends Element = HTMLElement>(selector: string) =>
    Array.from<T>(fixture.nativeElement.querySelectorAll(selector));

  it('un solo precio es un punto con su tienda y su medida, y no inventa una línea', () => {
    fixture.componentRef.setInput('series', [serie(null, [{ ms: dia(3), minor: 150 }])]);
    fixture.detectChanges();

    expect(q('svg')[0].getAttribute('aria-label')).toBe('Historial de precios');
    expect(q('.grafica__nombre')[0].textContent).toContain('Sin tienda');
    expect(q('.grafica__precio')[0].textContent).toContain(`${formatMoney(150)} / kg`);
    expect(q('circle')).toHaveSize(1);
    expect(q('path.grafica__linea')).toHaveSize(0);
    expect(q<HTMLButtonElement>('[data-test="item-tienda"]')[0].disabled).toBeTrue();
  });

  it('las flechas recorren las fechas y dicen lo que costaba en cada tienda', () => {
    fixture.componentRef.setInput('series', [
      serie('Tienda A', [
        { ms: dia(3), minor: 120 },
        { ms: dia(9), minor: 135 }
      ]),
      serie('Tienda B', [{ ms: dia(6), minor: 99 }])
    ]);
    fixture.detectChanges();
    const cursor = q('[data-test="precio-cursor"]')[0];
    const globo = () => q('[data-test="precio-globo"]')[0]?.textContent ?? '';
    const tecla = (key: string) => {
      cursor.dispatchEvent(new KeyboardEvent('keydown', { key }));
      fixture.detectChanges();
    };

    expect(globo()).toBe('');
    cursor.dispatchEvent(new FocusEvent('focus'));
    fixture.detectChanges();
    expect(globo()).toContain(formatDay(dia(9)));
    expect(globo()).toContain(formatMoney(99));
    tecla('ArrowLeft');
    expect(cursor.getAttribute('aria-valuetext')).toContain(`Tienda A ${formatMoney(120)} / kg`);
    tecla('Home');
    expect(globo()).not.toContain('Tienda B');
    tecla('Tab');
    expect(globo()).toContain(formatDay(dia(3)));
    tecla('Escape');
    expect(globo()).toBe('');

    const izquierda = q('.grafica__lienzo')[0].getBoundingClientRect().left;
    cursor.dispatchEvent(
      new PointerEvent('pointermove', { clientX: izquierda + 5000, pointerType: 'touch' })
    );
    cursor.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'touch' }));
    fixture.detectChanges();
    expect(globo()).toContain(formatDay(dia(9)));
    cursor.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
    fixture.detectChanges();
    expect(globo()).toBe('');
  });

  it('separa medidas, oculta tiendas y nunca se queda sin ninguna', () => {
    fixture.componentRef.setInput('series', [
      serie('Tienda A', [
        { ms: dia(3), minor: 100 },
        { ms: dia(9), minor: 110 }
      ]),
      serie('Tienda B', [{ ms: dia(6), minor: 99 }]),
      { ...serie('Tienda B', [{ ms: dia(6), minor: 900 }]), unidad: 'unit' }
    ]);
    fixture.detectChanges();
    const pulsar = (indice: number) => {
      q('[data-test="item-tienda"]')[indice].click();
      fixture.detectChanges();
    };

    expect(component.unidades()).toEqual(['kg', 'unit']);
    expect(q('circle')).toHaveSize(3);
    expect(q('.grafica__cambio')[0].textContent).toMatch(/▲\s+10/);
    pulsar(0);
    expect(q('circle')).toHaveSize(1);
    pulsar(1);
    expect(q('circle')).toHaveSize(3);
    q('.grafica__opcion')[1].click();
    fixture.detectChanges();
    expect(q('circle')).toHaveSize(1);
    expect(q('[data-test="item-tienda"]')).toHaveSize(1);
  });

  it('limita el periodo y se actualiza cuando cambian los precios', () => {
    fixture.componentRef.setInput('series', [
      serie('Tienda A', [
        { ms: dia(1), minor: 100 },
        { ms: dia(200), minor: 110 }
      ])
    ]);
    fixture.detectChanges();
    expect(component.rangos().map(({ dias }) => dias)).toEqual([90, null]);
    q('.grafica__opcion')[0].click();
    fixture.detectChanges();
    expect(q('circle')).toHaveSize(1);

    fixture.componentRef.setInput('series', [serie('Tienda A', [{ ms: dia(1), minor: 5000 }])]);
    fixture.detectChanges();
    expect(component.rangos()).toEqual([]);
    expect(component.geo()?.minorMax).toBe(5010);
  });
});
