/**
 * La navegacion: lo que ve quien entra por la puerta y lo que dice el titulo de la pestana.
 *
 * Un fichero por dominio porque con 600 claves en el service cada retoque habria generado conflictos
 * en todas las tandas a la vez. `as const` no es decoracion: es lo que da el tipo union de claves y, con
 * el `Record<keyof typeof es, string>` del lado ingles, hace que **una traduccion que falte sea un error
 * de compilacion** en lugar de una pantalla medio en espanol.
 */
export const navEs = {
  'app.name': 'HogarIA',
  'nav.calendar': 'Calendario',
  'nav.dashboard': 'Inicio',
  'nav.guest': 'Tu cuenta',
  'nav.household': 'Hogar',
  'nav.logout': 'Cerrar sesión',
  'nav.logs': 'Logs',
  'nav.pantry': 'Inventario',
  'nav.preferences': 'Preferencias',
  'nav.recipes': 'Recetas',
  'nav.receipts': 'Tickets',
  'nav.settings': 'Configuración',
  'nav.shopping': 'Compra',
  'nav.back': 'Volver',
  'nav.account': 'Mi cuenta',
  'nav.ai_config': 'Configuración de IA',
  'nav.ai_queue': 'Cola de IA',
  'nav.pending_actions': 'Acciones pendientes',
  'nav.pending_actions_n': '{n} sin revisar',
  'nav.planning': 'Planificar comidas',
  'nav.planned_meal': 'Comida planificada',
  'nav.replan': 'Replanificar',
  'nav.expiry': 'Caducidades',
  'nav.item': 'Artículo',
  'nav.item_edit': 'Editar artículo',
  'nav.catalog': 'Catálogo',
  'nav.categories': 'Categorías',
  'nav.products': 'Productos',
  'nav.receipt': 'Ticket',
  'nav.recipe': 'Receta',
  'nav.recipe_new': 'Nueva receta',
  'nav.recipe_edit': 'Editar receta',
  'nav.shopping_list': 'Lista'
} as const;

export const navEn: Record<keyof typeof navEs, string> = {
  'app.name': 'HogarIA',
  'nav.calendar': 'Calendar',
  'nav.dashboard': 'Home',
  'nav.guest': 'Your account',
  'nav.household': 'Household',
  'nav.logout': 'Log out',
  'nav.logs': 'Logs',
  'nav.pantry': 'Inventory',
  'nav.preferences': 'Preferences',
  'nav.recipes': 'Recipes',
  'nav.receipts': 'Receipts',
  'nav.settings': 'Settings',
  'nav.shopping': 'Shopping',
  'nav.back': 'Back',
  'nav.account': 'My account',
  'nav.ai_config': 'AI settings',
  'nav.ai_queue': 'AI queue',
  'nav.pending_actions': 'Pending actions',
  'nav.pending_actions_n': '{n} to review',
  'nav.planning': 'Plan meals',
  'nav.planned_meal': 'Planned meal',
  'nav.replan': 'Replan',
  'nav.expiry': 'Expiry dates',
  'nav.item': 'Item',
  'nav.item_edit': 'Edit item',
  'nav.catalog': 'Catalogue',
  'nav.categories': 'Categories',
  'nav.products': 'Products',
  'nav.receipt': 'Receipt',
  'nav.recipe': 'Recipe',
  'nav.recipe_new': 'New recipe',
  'nav.recipe_edit': 'Edit recipe',
  'nav.shopping_list': 'List'
};
