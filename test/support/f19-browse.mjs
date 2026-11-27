export async function browse(extension, enable) {
  const popup = await extension.context.newPage();
  try {
    await popup.goto(`chrome-extension://${extension.id}/popup.html`);
    await popup.getByRole('button', { name: enable ? 'Turn on browse mode' : 'Turn off browse mode' }).click();
    await popup.getByText(enable ? 'Browse mode is on.' : 'Browse mode is off.', { exact: true }).waitFor();
  } finally { await popup.close(); }
}
