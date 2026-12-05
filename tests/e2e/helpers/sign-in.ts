import { expect, type Page } from "@playwright/test";
import { latestMagicLink } from "./mailpit";

/** Signs in a brand-new random user through the UI and Mailpit. Returns the email used. */
export async function signIn(page: Page): Promise<string> {
  const email = `e2e-${crypto.randomUUID()}@example.test`;
  await page.goto("/sign-in");
  // The form is disabled until hydrated, so wait for it to be enabled, then click once.
  const send = page.getByRole("button", { name: "Email me a sign-in link" });
  await expect(send).toBeEnabled();
  await page.getByLabel("Email").fill(email);
  await send.click();
  await expect(page.getByText("Check your email")).toBeVisible({ timeout: 15_000 });
  await page.goto(await latestMagicLink(email));
  await expect(page).toHaveURL("/");
  return email;
}

/** Opens the avatar menu once it is hydrated (the trigger is disabled until then). */
export async function openAccountMenu(page: Page, item: string) {
  const trigger = page.getByRole("button", { name: "Account and settings" });
  await expect(trigger).toBeEnabled();
  await trigger.click();
  const entry = page.getByRole("menuitem", { name: item });
  await expect(entry).toBeVisible();
  return entry;
}
