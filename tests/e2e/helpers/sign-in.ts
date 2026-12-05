import { expect, type Page } from "@playwright/test";
import { latestMagicLink } from "./mailpit";

/** Signs in a brand-new random user through the UI and Mailpit. Returns the email used. */
export async function signIn(page: Page): Promise<string> {
  const email = `e2e-${crypto.randomUUID()}@example.test`;
  await page.goto("/sign-in");
  // A submit before hydration reloads the page, so retry until the form is live.
  // While the action is pending the button is disabled; wait instead of sending a second email.
  const send = page.getByRole("button", { name: "Email me a sign-in link" });
  await expect(async () => {
    if (await send.isEnabled()) {
      await page.getByLabel("Email").fill(email);
      await send.click();
    }
    await expect(page.getByText("Check your email")).toBeVisible({ timeout: 4000 });
  }).toPass({ timeout: 40_000 });
  await page.goto(await latestMagicLink(email));
  await expect(page).toHaveURL("/");
  return email;
}

/** Opens the avatar menu; retries because the top bar is swapped in after hydration. */
export async function openAccountMenu(page: Page, item: string) {
  const entry = page.getByRole("menuitem", { name: item });
  await expect(async () => {
    if (!(await entry.isVisible())) {
      await page.getByRole("button", { name: "Account and settings" }).click();
    }
    await expect(entry).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 15_000 });
  return entry;
}
