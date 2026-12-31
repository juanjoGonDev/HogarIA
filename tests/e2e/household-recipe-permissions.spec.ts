import { mkdirSync } from 'node:fs';
import { expect, test } from './fixtures';
import { createHousehold, readAccessToken, registerUser } from './helpers/auth';

test('an administrator decides whether a member edits or deletes their own recipes', async ({
  page,
  browser
}, testInfo) => {
  test.setTimeout(90_000);
  await registerUser(page, 'Admin recetas QA');
  await createHousehold(page, 'Casa recetas QA');
  const inviteUrl = (await page.locator('.invite-card__code').innerText()).trim();
  const inviteCode = new URL(inviteUrl).pathname.split('/').at(-1)!;

  const context = await browser.newContext({
    locale: 'es-ES',
    viewport: page.viewportSize() ?? undefined
  });
  const member = await context.newPage();
  try {
    await registerUser(member, 'Miembro recetas QA');
    await member.goto('/household');
    await member.getByRole('button', { name: /Unirse con código/i }).click();
    const join = member.getByRole('dialog', { name: 'Unirse a un Hogar' });
    await join.getByRole('textbox', { name: 'Código de invitación' }).fill(inviteCode);
    await join.getByRole('button', { name: 'Unirse', exact: true }).click();
    await expect(member.locator('.household-info__name')).toHaveText('Casa recetas QA');

    const headers = { authorization: `Bearer ${await readAccessToken(member)}` };
    const created = await member.request.post('/api/recipes', {
      headers,
      data: {
        name: 'Guiso QA',
        description: 'Receta sintética.',
        servings: 2,
        ingredients: [{ name: 'Tomate', quantity: 100, unit: 'g' }],
        steps: [{ stepNumber: 1, instruction: 'Cortar el tomate.' }]
      }
    });
    expect(created.status(), await created.text()).toBe(201);
    const { id } = ((await created.json()) as { data: { id: string } }).data;
    const editAction = member.locator('[data-test="recipe-edit-action"]');
    await member.goto(`/recipes?recipe=${id}`);
    await expect(editAction).toBeVisible();

    await page.goto('/household?tab=permissions');
    const picker = page.locator('[data-test="permissions-member-select"]');
    await picker.getByRole('button').click();
    await picker.getByRole('option', { name: /Miembro recetas QA/ }).click();
    const edit = page.getByRole('checkbox', { name: 'Editar sus recetas' });
    const remove = page.getByRole('checkbox', { name: 'Eliminar sus recetas' });
    await expect(edit).toBeChecked();
    await expect(remove).toBeChecked();
    await expect(page.getByText('Gestionar inventario')).toHaveCount(0);
    await expect(page.getByText('Gestionar roles y permisos')).toHaveCount(0);
    await edit.uncheck();
    await remove.uncheck();
    const [scrollWidth, innerWidth] = await page.evaluate(() => [
      document.documentElement.scrollWidth,
      window.innerWidth
    ]);
    expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
    const directory = `.e2e-screenshots/recipe-permissions/${testInfo.project.name}`;
    mkdirSync(directory, { recursive: true });
    await page.locator('.permissions-editor__fields').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${directory}/permissions.png`, animations: 'disabled' });
    await page.locator('[data-test="permissions-save"]').click();
    await expect(page.locator('.toast--success')).toBeVisible();

    await member.goto(`/recipes?recipe=${id}`);
    await expect(member.getByRole('heading', { name: 'Guiso QA' }).first()).toBeVisible();
    await expect(editAction).toHaveCount(0);
    const url = `/api/recipes/${id}`;
    expect((await member.request.patch(url, { headers, data: { name: 'Otro' } })).status()).toBe(
      403
    );
    expect((await member.request.delete(url, { headers })).status()).toBe(403);
  } finally {
    await context.close();
  }
});
