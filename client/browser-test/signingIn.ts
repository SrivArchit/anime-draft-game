// What the account tests do in the windows for signing up and in.

import type { Page } from 'playwright-core';
import { button, heading } from './browser.ts';

export const strongPassword = 'seven purple kites';
export const inWindow = (page: Page) => page.getByRole('dialog');

export async function fill(page: Page, fields: Record<string, string>): Promise<void> {
  for (const [label, text] of Object.entries(fields)) await inWindow(page).getByLabel(label, { exact: true }).fill(text);
}

export const press = (page: Page, name: string) => inWindow(page).getByRole('button', { name, exact: true }).click();

/** Waits until the start page plays under this account. */
export const playsAs = (page: Page, username: string) => page.locator('[data-player]').getByText(username, { exact: true }).waitFor();
/** Waits until the start page asks for a name again. */
export const isGuest = async (page: Page): Promise<void> => {
  await button(page, 'Sign in').waitFor();
  await page.getByLabel('Your name').waitFor();
};

/** Reads the code and says that it's saved. */
export async function saveCode(page: Page): Promise<string> {
  await heading(page, 'Save your recovery code').waitFor();
  const code = (await page.locator('[data-code]').innerText()).replace(/\s/g, '');
  await press(page, 'I’ve saved it');
  await inWindow(page).waitFor({ state: 'hidden' });
  return code;
}

/** Opens the window for signing in, and the form if Google's button came first. */
export async function openForm(page: Page): Promise<void> {
  if (!(await inWindow(page).isVisible())) await button(page, 'Sign in').click();
  const link = inWindow(page).getByRole('button', { name: 'Use a username and password' });
  await inWindow(page).getByRole('heading', { name: 'Sign in' }).waitFor();
  if (await link.isVisible()) await link.click();
}

/** Makes an account from the start page, and returns its recovery code. */
export async function signUp(page: Page, username: string, password = strongPassword): Promise<string> {
  await openForm(page);
  await press(page, 'Create an account');
  await fill(page, { Username: username, Password: password });
  await press(page, 'Create account');
  const code = await saveCode(page);
  await playsAs(page, username);
  return code;
}

/** Only sends the form. The test says what should happen then. */
export async function signIn(page: Page, username: string, password = strongPassword): Promise<void> {
  await openForm(page);
  await fill(page, { Username: username, Password: password });
  await press(page, 'Sign in');
}

export async function openProfile(page: Page, username: string): Promise<void> {
  await button(page, `${username}, your profile`).click();
  await page.getByRole('heading', { level: 1, name: username, exact: true }).waitFor();
}
