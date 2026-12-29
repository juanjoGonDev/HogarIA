import { Routes } from '@angular/router';

export const RECIPES_ROUTES: Routes = [
  {
    path: 'new',
    data: { title: 'nav.recipe_new', back: '/recipes' },
    loadComponent: () => import('./recipe-edit.component').then((m) => m.RecipeEditComponent)
  },
  {
    path: ':id/edit',
    data: { title: 'nav.recipe_edit', back: '/recipes' },
    loadComponent: () => import('./recipe-edit.component').then((m) => m.RecipeEditComponent)
  },
  {
    path: '',
    data: {
      title: 'nav.recipes',
      detail: { query: 'recipe', title: 'nav.recipe', back: '/recipes' }
    },
    loadComponent: () => import('./recipes.component').then((m) => m.RecipesComponent)
  }
];
