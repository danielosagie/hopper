export default async function createListing({ page, item }) {
  await page.locator('#img-file-input').setInputFiles(item.photoPaths);
  await page.locator('#apply').click();
  await page.locator('input[data-vv-name="title"]').fill(item.title);
  await page.locator('textarea[data-vv-name="description"]').fill(item.description);
  await page.locator('[data-key="category"] .dropdown__selector').click();
  await page.locator('[data-key="category"]').getByRole('option', { name: item.department, exact: true }).click();
  await page.locator('[data-key="category"]').getByRole('option', { name: item.leaf, exact: true }).click();
  await page.locator('[data-key="condition"] .dropdown__selector').click();
  await page.locator('[data-key="condition"]').getByRole('option', { name: item.conditionShown }).click();
  await page.locator('input[placeholder="Enter the Brand/Designer"]').fill(item.brand);
  await page.locator('input[data-vv-name="listingPrice"]').fill(item.price);
  await page.locator('#listing-price-modal-original-price-input').fill(item.originalPrice);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Single Item', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'List This Item', exact: true }).click();
}
