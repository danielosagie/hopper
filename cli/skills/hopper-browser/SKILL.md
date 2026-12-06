---
name: hopper-browser
description: Use the Hopper shell to read an offline browser fixture, fill a draft, or preview changes.
---

Hopper keeps the browser session across shell calls. Start with `hopper snapshot` when the page is already open. Otherwise run `hopper open '<url>'`.

Use the IDs in the view. An `n123` ref works for buttons, links, fields and text. A number next to a field also works as a field ID. After each action, read the receipt and view diff. Use the latest IDs after a re-render. On error, use the candidates and the suggested command. Use `hopper snapshot --full` for more rows and `hopper read '<text>'` to find matching visible text. Run `hopper <command> --help` for command arguments.

Stay on the fixture. Review the visible state, call `hopper done '<summary>'`, then return the answer the task requested, including any values it asks for. If the task is incomplete or you cannot verify it, report UNKNOWN and say what you verified.

### Fill a draft

Use the current IDs from `hopper snapshot`.

```sh
hopper fill n17 'Taylor Example'
hopper choose n26 'Standard'
hopper check n32
hopper snapshot
hopper done 'Name and option set. The checkbox is checked.'
```

### Read a value

```sh
hopper read 'Reference'
hopper read n51
hopper done 'The reference is DEMO-84.'
```

### Run several steps in one call

```sh
hopper exec <<'HOPPER'
await fill('Name', 'Taylor Example');
const field = await read('Name');
await expect(field.value, 'Taylor Example', 'Name retained');
return field.value;
HOPPER
```

Programs use guarded async JavaScript. `await find({text, role, exact})` returns visible refs. `await read(target)` reads a field or element. Use `await page.act({op: 'click', ref: 'n42'})` to click by ref or a `page` locator to click by name. Use `return` to print the result.
