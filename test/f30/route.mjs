import { hopperEnv } from '../../src/env.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { visionBrowser } from '../../src/vision-browser.mjs';
import { visionSession } from '../../src/vision.mjs';
import { hostPressure } from '../../src/timing.mjs';
const out = hopperEnv('HOPPER_F30_EVIDENCE') || 'research/evidence/f30';
const videoDir = hopperEnv('HOPPER_F30_VIDEO') || '/tmp/fc-f30-live';
const geocodes=(await readFile(join(out,'route-geocodes.jsonl'),'utf8')).trim().split('\n').map(JSON.parse)
 .map(row=>row.result?.result.addressMatches[0]).filter(Boolean);
if(geocodes.length!==2)throw Error('Two Census geocodes required');
const route=geocodes.map(({coordinates})=>[coordinates.y.toFixed(6),coordinates.x.toFixed(6)].join(',')).join(';');
const url='https://www.openstreetmap.org/directions?engine=fossgis_osrm_foot&route='+route;
const log = r => console.log(JSON.stringify(r));
const shell = await visionBrowser({ headed:true, videoDir, record:log });
try {
 for (const id of ['first','replay']) {
  const tab=await shell.tab();
  const v=visionSession(tab,{ready:()=>tab.page.waitForFunction(() => /Distance:\s*[\d.]+\s*(?:km|m)\./.test(document.body.innerText),{},{timeout:15000})});
  const start=Date.now(), pressure=await hostPressure();
  try {
   if(id==='first') {
    const text='Distance: 1.9km.';
    const result=await v.learn(url,[{op:'readVisibleLabels',check:{text}}],join(out,'osm.skill.json'));
    log({id,url,geocodes,text,result,ms:Date.now()-start,pressure});
   } else {
    const result=await v.replay(join(out,'osm.skill.json'));
    log({id,url,result,ms:Date.now()-start,pressure});
   }
   await writeFile(join(out,'osm-'+id+'-route.png'),await v.capture());
   await wait(4700);
  } catch(error){ log({id,ms:Date.now()-start,pressure,error:error.stack}); }
  finally{await tab.close();log({id,video:await tab.video.path()});}
 }
} finally { await shell.close();log({audit:shell.counts}); }
