const warned = new Set();

export function hopperEnv(name, legacy = name.replace(/^HOPPER_/, 'FC_')) {
  const oldValue = process.env[legacy];
  if (oldValue !== undefined && !warned.has(legacy)) {
    warned.add(legacy);
    console.error(`${legacy} is deprecated. Use ${name}.`);
  }
  return process.env[name] ?? oldValue;
}
