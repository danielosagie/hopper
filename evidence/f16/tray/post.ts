export default async function createListing({ page, item }) {
  await page.getByRole("textbox", { name: "Title", exact: true }).fill(item.title);
  await page.getByRole("textbox", { name: "Price", exact: true }).fill(item.price);
  await page.getByRole("textbox", { name: "Description", exact: true }).fill(item.description);
  await page.getByRole("combobox", { name: "Category", exact: true }).click();
  await page.getByRole("button", { name: `${item.category} Shipping available`, exact: true }).click();
  await page.getByRole("combobox", { name: "Condition", exact: true }).click();
  await page.getByRole("option", { name: item.condition, exact: true }).click();
  const details = page.getByRole("button", { name: "More details Attract more interest by including more details.", exact: true, expanded: false });
  if (await details.isVisible()) {
    await details.click();
  }
  await page.getByRole("textbox", { name: "SKU", exact: true }).fill(item.sku);
  await page.locator("div[role=form][aria-label=\"Marketplace\"] input[type=\"file\"][accept=\"image/*,image/heif,image/heic\"][multiple]").setInputFiles(item.photoPaths);
  await page.getByRole("button", { name: "Next", exact: true }).click();
}
