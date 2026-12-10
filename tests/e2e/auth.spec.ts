import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { openAccountMenu, signIn } from "./helpers/sign-in";

test("signs in with a magic link and sees the shell", async ({ page }) => {
  await signIn(page);
  const tabs = page.getByRole("navigation", { name: "Orbit" });
  for (const name of ["Today", "Week", "Areas", "Inbox", "Me"]) {
    await expect(tabs.getByRole("link", { name })).toBeVisible();
  }
  await tabs.getByRole("link", { name: "Areas" }).click();
  await expect(page).toHaveURL("/areas");
  await expect(page.getByRole("link", { name: /^School/ })).toBeVisible();
});

test("an expired link explains itself", async ({ page }) => {
  await page.goto("/auth/callback?code=bogus");
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(page.getByText("That link has expired. Send a new one.")).toBeVisible();
});

test("signed-out users are sent to sign in", async ({ page }) => {
  await page.goto("/week");
  await expect(page).toHaveURL(/\/sign-in$/);
});

test("signs out through the account menu", async ({ page }) => {
  await signIn(page);
  await (await openAccountMenu(page, "Sign out")).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.goto("/week");
  await expect(page).toHaveURL(/\/sign-in$/);
});

test("export downloads JSON", async ({ page }) => {
  await signIn(page);
  await (await openAccountMenu(page, "Data and privacy")).click();
  await expect(page).toHaveURL("/settings/privacy");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download" }).click();
  const file = await (await download).path();
  const data = JSON.parse(await readFile(file, "utf8"));
  expect(data.profile.id).toBeTruthy();
});

test("deleting the account signs out this browser", async ({ page, context }) => {
  await signIn(page);
  const second = await context.newPage();
  await second.goto("/week");
  await expect(second).toHaveURL(/\/week$/);

  await page.goto("/settings/privacy");
  await page.getByLabel("Type delete to confirm").fill("delete");
  await page.getByRole("button", { name: "Delete account" }).click();
  await expect(page).toHaveURL("/sign-in?deleted=1");
  await expect(page.getByText("Your account and all its data are deleted.")).toBeVisible();

  await second.reload();
  await expect(second).toHaveURL(/\/sign-in$/);
});
