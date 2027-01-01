export function safeExternalUrl(value?: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

/** The photo of a recipe, kept by this server or on a secure external address. */
export function recipeImageUrl(image?: string | null): string | null {
  if (image && /^\/api\/recipe-images\/[a-f0-9]{24}$/.test(image)) return image;
  return safeExternalUrl(image);
}
