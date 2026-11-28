const started = performance.now();
for (const [phase, url] of [
  ['emitter', 'file:///F:/anorha-fc/fc/integrations/tray/emit.mjs'],
  ['manifest', 'file:///F:/anorha-fc/tray/src/platforms/manifest.ts'],
  ['judge', 'file:///F:/anorha-fc/tray/scripts/fc-strict-replay.ts'],
]) {
  const before = performance.now();
  console.log(JSON.stringify({event:'start', phase, elapsedMs: Math.round(before - started)}));
  await import(url);
  const cpu = process.cpuUsage();
  console.log(JSON.stringify({event:'end', phase, phaseMs: Math.round(performance.now() - before), userCpuMs: Math.round(cpu.user/1000), systemCpuMs: Math.round(cpu.system/1000)}));
}
