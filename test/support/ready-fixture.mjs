import { beforeEach, test } from 'node:test';

export function readyFixture(open) {
  const setups = new Map();
  const fixtures = new WeakMap();
  beforeEach(async t => {
    if (setups.has(t.name)) fixtures.set(t, await open(t, setups.get(t.name)));
  });
  return (name, { timeout, ...setup }, run) => {
    setups.set(name, setup);
    test(name, { timeout }, t => run(fixtures.get(t), t));
  };
}
