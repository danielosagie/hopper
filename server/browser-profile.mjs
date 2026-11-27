export function browserProfile() {
  if (process.env.FC_BROWSER_PROFILE !== '1') return;
  const rows = {};
  return {
    rows,
    measure(name, operation) {
      const start = performance.now();
      return operation().finally(() => {
        const row = rows[name] ??= { calls: 0, ms: 0 };
        row.calls++;
        row.ms += performance.now() - start;
      });
    },
  };
}
