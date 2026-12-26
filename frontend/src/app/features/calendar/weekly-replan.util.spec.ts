import { formatReplannedMealNotes } from './weekly-replan.util';

describe('replanned meal details', () => {
  it('keeps description, ingredients, and estimated time together in the saved notes', () => {
    expect(
      formatReplannedMealNotes({
        description: 'Salsa de tomate asada.',
        ingredients: ['tomate', 'cebolla'],
        estimatedTime: 25
      })
    ).toBe(
      'Descripción: Salsa de tomate asada.\nIngredientes: tomate, cebolla\nTiempo estimado: 25 min.'
    );
  });

  it('caps persisted notes at the server limit', () => {
    expect(
      formatReplannedMealNotes({ description: 'x'.repeat(5000), ingredients: [], estimatedTime: 5 })
    ).toHaveSize(4000);
  });
});
