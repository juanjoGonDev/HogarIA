export interface ReplannedMealDetails {
  description: string;
  ingredients: readonly string[];
  estimatedTime: number;
}

/** Keep the usable AI details in the meal's existing notes field without storing provider payloads. */
export function formatReplannedMealNotes(details: ReplannedMealDetails): string {
  return [
    `Descripción: ${details.description.trim()}`,
    `Ingredientes: ${details.ingredients
      .map((item) => item.trim())
      .filter(Boolean)
      .join(', ')}`,
    `Tiempo estimado: ${Math.max(0, Math.trunc(details.estimatedTime))} min.`
  ]
    .join('\n')
    .slice(0, 4000);
}
