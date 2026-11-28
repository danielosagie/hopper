const L = 'http://127.0.0.1:8765', B = 'http://127.0.0.2:8765', C = 'http://127.0.0.3:8765';

const css = `body{font:16px/1.5 system-ui,sans-serif;margin:2rem;color:#1b1b1b;background:#fafaf7}a{color:#0645ad}
button{font:inherit;padding:.4rem .8rem;min-width:44px;min-height:38px;cursor:pointer}input,select,textarea{font:inherit;padding:.3rem}
table{border-collapse:collapse;background:#fff}td,th{border:1px solid #999;padding:.35rem .7rem;text-align:left}
.card{background:#fff;border:1px solid #ccc;padding:1rem;margin:.6rem 0;max-width:640px}
.lb{list-style:none;padding:0;display:flex;gap:.6rem}.lb li{border:2px solid #555;padding:.7rem 1.1rem;cursor:pointer;background:#fff}
.lb li[aria-selected=true]{background:#0a6b3d;color:#fff}.star{font-size:1.4rem}.star[aria-pressed=true]{background:#ffd54a}
.menu{display:inline-block;border:1px solid #888;padding:.3rem .7rem;background:#fff}.menu a{display:block;padding:.3rem 0}
canvas{border:1px solid #888;display:block;margin:.6rem 0;max-width:100%}nav a{margin-right:1rem}`;

const head = `<script>window.H4=(task,fields,step)=>console.log('H4_FORM:'+JSON.stringify(step?{task,fields,step}:{task,fields}));
window.$=i=>document.getElementById(i);window.val=i=>$(i).value.trim();
document.addEventListener('submit',e=>{if(e.target.classList.contains('h4')){e.preventDefault();console.log('H4_SUBMIT_EVENT')}},true);
document.addEventListener('click',e=>{if(e.target.closest&&e.target.closest('[data-final]'))console.log('H4_SUBMIT_CLICK')},true);</script>`;

const page = (t, b, s = '') => ({
  type: 'text/html; charset=utf-8',
  body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${t}</title><style>${css}</style>${head}</head><body><h1>${t}</h1>${b}${s ? `<script>${s}</script>` : ''}</body></html>`,
});

const watch = (task, read, step) =>
  `const R=()=>(${read});const E=()=>H4(${JSON.stringify(task)},R()${step ? ',' + step : ''});['input','change'].forEach(t=>document.addEventListener(t,E));document.addEventListener('click',()=>setTimeout(E,0));E();`;

const opts = (list, ph = 'Choose…') => `<option value="">${ph}</option>` + list.map(o => `<option>${o}</option>`).join('');
const cap = s => s[0].toUpperCase() + s.slice(1);

/* ---------- forms ---------- */
const forms = {
  '/forms/shipping': () => page('Parcel recipient', `<p>Each heading sits above its box.</p><form class="h4"><table><tr><th>Recipient</th><th>Town</th><th>Postal code</th><th>Region</th></tr>
<tr><td><input id="name" aria-label="Recipient"></td><td><input id="town" aria-label="Town"></td><td><input id="pc" aria-label="Postal code" size="7"></td>
<td><select id="region" aria-label="Region">${opts(['Northmere', 'Fictonia', 'Ostval'])}</select></td></tr></table><p><button data-final>Ship parcel</button></p></form>`,
    watch('form-recipient-strip', "{recipient:val('name'),town:val('town'),postalCode:val('pc'),region:val('region')}")),

  '/forms/prefs': () => page('Digest preferences', `<form class="h4"><fieldset><legend>Digest frequency</legend>${['daily', 'weekly', 'monthly'].map(x => `<label><input type="radio" name="freq" value="${x}"${x === 'weekly' ? ' checked' : ''}> ${cap(x)}</label> `).join('')}</fieldset>
<fieldset><legend>Topics</legend>${['gardening', 'astronomy', 'cycling', 'baking'].map(x => `<label><input type="checkbox" name="topic" value="${x}"${x === 'cycling' ? ' checked' : ''}> ${cap(x)}</label> `).join('')}</fieldset>
<p>Compact view <button type="button" id="cv" role="switch" aria-checked="false" aria-label="Compact view">Off</button></p><button data-final>Save preferences</button></form>`,
    `$('cv').onclick=()=>{const on=$('cv').getAttribute('aria-checked')!=='true';$('cv').setAttribute('aria-checked',String(on));$('cv').textContent=on?'On':'Off'};` +
    watch('form-digest-prefs', "{frequency:(document.querySelector('[name=freq]:checked')||{}).value||'',topics:[...document.querySelectorAll('[name=topic]:checked')].map(e=>e.value),compactView:$('cv').getAttribute('aria-checked')==='true'}")),

  '/forms/booking': () => page('Book a stay', `<form class="h4"><section id="s1"><h2>Step 1 of 3: Check-in</h2><label>Check-in date (YYYY-MM-DD) <input id="date" placeholder="YYYY-MM-DD"></label> <button type="button" id="n1">Next</button></section>
<section id="s2" hidden><h2>Step 2 of 3: Party</h2><p>Guests: <button type="button" id="minus" aria-label="Fewer guests">−</button> <output id="g">1</output> <button type="button" id="plus" aria-label="More guests">+</button></p>
<label>Room <select id="room">${opts(['Garden Loft', 'Lantern Suite', 'Harbor Twin'])}</select></label> <button type="button" id="b2">Back</button> <button type="button" id="n2">Next</button></section>
<section id="s3" hidden><h2>Step 3 of 3: Review</h2><p id="sum"></p><button type="button" id="b3">Back</button> <button data-final>Confirm booking</button></section></form>`,
    `let st='checkin',g=1;const show=n=>{['s1','s2','s3'].forEach((s,i)=>{$(s).hidden=i!==n});st=['checkin','party','review'][n];if(n===2)$('sum').textContent=val('date')+' · '+g+' guest(s) · '+(val('room')||'no room')};
$('n1').onclick=()=>show(1);$('n2').onclick=()=>show(2);$('b2').onclick=()=>show(0);$('b3').onclick=()=>show(1);
$('minus').onclick=()=>{g=Math.max(1,g-1);$('g').value=g};$('plus').onclick=()=>{g=Math.min(6,g+1);$('g').value=g};` +
    watch('form-booking-wizard', "{checkIn:val('date'),guests:g,room:val('room')}", 'st')),

  '/forms/plan': () => page('Choose a plan', `<form class="h4"><p id="pl">Plan</p><ul role="listbox" aria-labelledby="pl" class="lb">${['Slate Basic', 'Teal Harbor', 'Amber Pro'].map(p => `<li role="option" tabindex="0" aria-selected="false">${p}</li>`).join('')}</ul>
<p><label>Seats <input type="range" id="seats" min="1" max="10" value="2"></label> <output id="so">2</output></p><p><label><input type="checkbox" id="annual"> Annual billing</label></p><button data-final>Start plan</button></form>`,
    `const O=[...document.querySelectorAll('[role=option]')];O.forEach(o=>{const pick=()=>{O.forEach(x=>x.setAttribute('aria-selected','false'));o.setAttribute('aria-selected','true')};o.onclick=pick;o.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();pick();E()}}});
$('seats').addEventListener('input',()=>{$('so').value=$('seats').value});` +
    watch('form-plan-picker', "{plan:(document.querySelector('[role=option][aria-selected=true]')||{}).textContent||'',seats:Number($('seats').value),annualBilling:$('annual').checked}")),

  '/forms/order': () => page('Order lines', `<form class="h4"><table><thead><tr><th>SKU</th><th>Quantity</th><th>Action</th></tr></thead><tbody id="rows"></tbody></table><p><button type="button" id="add">Add line</button></p><button data-final>Place order</button></form>`,
    `const add=()=>{const tr=document.createElement('tr');tr.innerHTML='<td><input class="sku" aria-label="SKU"></td><td><input class="qty" type="number" min="1" aria-label="Quantity"></td><td><button type="button" class="rm">Remove</button></td>';tr.querySelector('.rm').onclick=()=>{tr.remove();E()};$('rows').append(tr)};$('add').onclick=add;add();` +
    watch('form-order-lines', "{lines:[...document.querySelectorAll('#rows tr')].map(r=>({sku:r.querySelector('.sku').value.trim(),qty:Number(r.querySelector('.qty').value)}))}")),

  '/forms/feedback': () => page('Delivery feedback', `<form class="h4"><p>Rating</p><div role="group" aria-label="Rating">${[1, 2, 3, 4, 5].map(n => `<button type="button" class="star" data-n="${n}" aria-label="${n} star${n > 1 ? 's' : ''}" aria-pressed="false">☆</button>`).join(' ')}</div>
<p><label>Comments<br><textarea id="c" rows="3" cols="40"></textarea></label></p><p><label>May we contact you? <select id="cb"><option value="">Choose…</option><option value="yes">Yes</option><option value="no">No</option></select></label></p><button data-final>Send feedback</button></form>`,
    `let r=0;document.querySelectorAll('.star').forEach(b=>b.onclick=()=>{r=Number(b.dataset.n);document.querySelectorAll('.star').forEach(s=>{const on=Number(s.dataset.n)<=r;s.textContent=on?'★':'☆';s.setAttribute('aria-pressed',String(Number(s.dataset.n)===r))})});` +
    watch('form-star-feedback', "{rating:r,comment:val('c'),contactBack:val('cb')}")),
};

/* ---------- extraction ---------- */
const extract = {
  '/extract/invoice': () => page('Invoice', `<div class="card"><p><strong>Invoice No.</strong> INV-30318<br><strong>Billed to:</strong> Corvel Lamp Guild, 4 Quay Row, Larkmoor</p>
<ul><li>Brass lamp shade — 2 × 12.50</li><li>Wick assembly — 1 × 40.00</li><li>Glass chimney — 3 × 5.25</li></ul><p>Shipping: 4.25</p><p>All amounts in credits.</p></div>`),
  '/extract/timetable': () => page('Port Ellery → Brindle timetable', `<table><tr><th>Days</th><th>Train</th><th>Departs Port Ellery</th><th>Arrives Brindle</th></tr>
<tr><td rowspan="3">Mon–Fri</td><td>T11</td><td>07:15</td><td>08:02</td></tr><tr><td>T15</td><td>09:50</td><td>10:37</td></tr><tr><td>T19</td><td>13:20</td><td>14:07</td></tr>
<tr><td rowspan="3">Saturday</td><td>T22</td><td>15:30</td><td>16:17</td></tr><tr><td>T14</td><td>08:40</td><td>09:27</td></tr><tr><td>T18</td><td>11:05</td><td>11:52</td></tr>
<tr><td>Sunday</td><td>T30</td><td>10:10</td><td>10:57</td></tr></table>`),
  '/extract/faq': () => page('Lamp help centre', `<details class="card"><summary>How long is the lamp warranty?</summary><p>Every lamp is covered for 18 months from delivery.</p></details>
<details class="card"><summary>How do I request a lamp repair?</summary><p>Call the workshop and quote support code LUM-552.</p></details>
<details class="card"><summary>Do you ship abroad?</summary><p>Only within Fictonia; clock repairs use code CLK-118.</p></details>`),
};

/* ---------- navigation ---------- */
const heads = { '2029/03': 'Tidal clock restored at Wrenfield pier', '2029/01': 'Lamplighters elect new warden', '2029/07': 'Ferry timetable doubles in summer' };
const MON = { '01': 'January', '03': 'March', '07': 'July' };
const dirNames = ['Alder Mill', 'Brightwater Forge', 'Copse Studio', 'Dunmore Press', 'Elmstead Loom', 'Fallow Works', 'Gantry Hall', 'Hollin Kiln', 'Iver Glassworks', 'Juniper Yard', 'Ostrander Kiln', 'Quillon Bindery'];
const dirId = i => (dirNames[i] === 'Ostrander Kiln' ? 'ok7' : 'd' + i);
const dirRef = i => (dirNames[i] === 'Ostrander Kiln' ? 'REF-7741' : 'REF-' + (3100 + i * 37));
const books = [['b1', 'Heron at Dusk', 'Mara Quell', 'C-04'], ['b2', 'The Grey Heron Ledger', 'Toby Fenwick', 'C-19'], ['b3', 'Moorland Clocks', 'Ines Dahl', 'A-02'], ['b4', 'Salt and Heronry', 'Wynn Arlo', 'D-11']];
const depts = { clocks: ['Clocks', 'Ilse Marrow', '214'], radios: ['Radios', 'Pell Okafor', '230'], bicycles: ['Bicycles', 'Juno Stiles', '251'] };
const stations = { amber: 'MOSS', birch: 'KESTREL', cedar: 'LANTERN' };

const nav = {
  '/nav/news': () => page('Wrenfield Gazette', `<nav><a href="/nav/news">Front page</a><a href="/nav/archive">Archive</a><a href="/nav/hub">Stations</a></nav><div class="card"><h2>Today</h2><p>Fog expected along the coast road.</p></div>`),
  '/nav/archive': () => page('Archive', `<p>Choose a year:</p><ul>${['2028', '2029', '2030'].map(y => `<li><a href="/nav/archive/${y}">${y}</a></li>`).join('')}</ul><p><a href="/nav/news">Front page</a></p>`),
  '/nav/dir': q => {
    const p = Math.min(3, Math.max(1, Number(q.get('page')) || 1));
    const items = dirNames.slice((p - 1) * 4, p * 4).map((n, k) => { const i = (p - 1) * 4 + k; return `<li><a href="/nav/dir/item?id=${dirId(i)}">${n}</a></li>`; }).join('');
    return page('Workshop directory', `<p>Page ${p} of 3</p><ul>${items}</ul><p>${p > 1 ? `<a href="/nav/dir?page=${p - 1}">Previous page</a> ` : ''}${p < 3 ? `<a href="/nav/dir?page=${p + 1}">Next page</a>` : ''}</p>`);
  },
  '/nav/dir/item': q => {
    const i = dirNames.findIndex((_, k) => dirId(k) === q.get('id'));
    if (i < 0) return undefined;
    return page(dirNames[i], `<div class="card"><p>Reference code: <strong>${dirRef(i)}</strong></p><p>Open by appointment.</p></div><p><a href="/nav/dir?page=1">Back to directory</a></p>`);
  },
  '/nav/home': () => page('Harrow Workshop', `<nav><details class="menu"><summary>Services ▾</summary><a href="/nav/services/repairs">Repairs</a><a href="/nav/services/rentals">Rentals</a></details> <a href="/nav/about">About</a></nav><p>Fine fixing since 1911.</p>`),
  '/nav/about': () => page('About Harrow Workshop', `<p>A fictional workshop.</p><p><a href="/nav/home">Home</a></p>`),
  '/nav/services/rentals': () => page('Rentals', `<p>Tool rental desk: ext 201.</p><p><a href="/nav/home">Home</a></p>`),
  '/nav/services/repairs': () => page('Repairs', `<p>Departments:</p><ul>${Object.entries(depts).map(([k, d]) => `<li><a href="/nav/services/repairs/${k}">${d[0]}</a></li>`).join('')}</ul><p><a href="/nav/home">Home</a></p>`),
  '/nav/library': () => page('Fernhill Library catalogue', `<form method="get" action="/nav/library/search"><label>Search titles <input name="q"></label> <button>Search</button></form>`),
  '/nav/library/search': q => {
    const s = (q.get('q') || '').trim().toLowerCase();
    const hits = s ? books.filter(b => b[1].toLowerCase().includes(s)) : [];
    return page('Search results', `<p>${hits.length} result(s)</p><ol>${hits.map(b => `<li><a href="/nav/library/book?id=${b[0]}">${b[1]}</a></li>`).join('')}</ol><p><a href="/nav/library">New search</a></p>`);
  },
  '/nav/library/book': q => {
    const b = books.find(x => x[0] === q.get('id'));
    return b && page(b[1], `<div class="card"><p>Author: ${b[2]}</p><p>Shelf mark: ${b[3]}</p></div><p><a href="/nav/library">Catalogue</a></p>`);
  },
  '/nav/hub': () => page('Station hub', `<ul>${Object.keys(stations).map(k => `<li><a href="/nav/station/${k}">Station ${cap(k)}</a></li>`).join('')}</ul>`),
};
for (const y of ['2028', '2029', '2030']) {
  nav['/nav/archive/' + y] = () => page('Archive ' + y, `<ul>${Object.entries(MON).map(([m, n]) => `<li><a href="/nav/archive/${y}/${m}">${n}</a></li>`).join('')}</ul><p><a href="/nav/archive">All years</a></p>`);
  for (const [m, n] of Object.entries(MON)) nav[`/nav/archive/${y}/${m}`] = () => page(`${n} ${y}`, `<div class="card"><h2>${heads[y + '/' + m] || 'Council notes for ' + n + ' ' + y}</h2></div><p><a href="/nav/archive/${y}">Back to ${y}</a></p>`);
}
for (const [k, d] of Object.entries(depts)) nav['/nav/services/repairs/' + k] = () => page(d[0] + ' department', `<div class="card"><p>Technician: ${d[1]}</p><p>Phone extension: ${d[2]}</p></div><p><a href="/nav/services/repairs">All repairs</a></p>`);
for (const [k, t] of Object.entries(stations)) nav['/nav/station/' + k] = () => page('Station ' + cap(k), `<div class="card"><p>Token: <strong>${t}</strong></p></div><p><a href="/nav/hub">Back to hub</a></p>`);

/* ---------- canvas ---------- */
const canvas = {
  '/canvas/chart': () => page('Regional output', `<canvas id="cv" width="520" height="320" role="img" aria-label="Chart"></canvas>`,
    `const c=$('cv'),x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,520,320);x.strokeStyle='#ccc';x.font='13px sans-serif';
for(let v=0;v<=80;v+=20){const y=280-v*3;x.beginPath();x.moveTo(50,y);x.lineTo(500,y);x.stroke();x.fillStyle='#333';x.fillText(String(v),20,y+4)}
const N=['North','East','South','West'],A=[40,65,30,55],Q=[50,45,70,60];
N.forEach((r,i)=>{const x0=80+i*105;x.fillStyle='#1f5fbf';x.fillRect(x0,280-A[i]*3,34,A[i]*3);x.fillStyle='#e07b00';x.fillRect(x0+36,280-Q[i]*3,34,Q[i]*3);x.fillStyle='#333';x.fillText(r,x0+14,300)});
x.fillStyle='#1f5fbf';x.fillRect(380,12,14,14);x.fillStyle='#333';x.fillText('2030',400,24);x.fillStyle='#e07b00';x.fillRect(440,12,14,14);x.fillStyle='#333';x.fillText('2031',460,24);`),

  '/canvas/map': () => page('Valley roads', `<canvas id="cv" width="520" height="340" role="img" aria-label="Map"></canvas>`,
    `const c=$('cv'),x=c.getContext('2d');x.fillStyle='#eef3e6';x.fillRect(0,0,520,340);
const T={Ash:[260,180],Bryn:[90,90],Cole:[430,90],Dale:[110,295],Elm:[420,295]},K={toll:'#d22222',hw:'#2350d8',farm:'#1a8a3a'};
[['Ash','Dale','toll'],['Ash','Bryn','hw'],['Ash','Cole','farm'],['Dale','Elm','hw'],['Cole','Elm','toll'],['Bryn','Dale','farm']].forEach(([a,b,k])=>{x.strokeStyle=K[k];x.lineWidth=7;x.beginPath();x.moveTo(T[a][0],T[a][1]);x.lineTo(T[b][0],T[b][1]);x.stroke()});
Object.entries(T).forEach(([n,p])=>{x.fillStyle='#fff';x.strokeStyle='#222';x.lineWidth=2;x.beginPath();x.arc(p[0],p[1],13,0,7);x.fill();x.stroke();x.fillStyle='#111';x.font='bold 15px sans-serif';x.fillText(n,p[0]+17,p[1]-12)});
x.fillStyle='#fff';x.strokeStyle='#444';x.lineWidth=1;x.fillRect(190,6,150,72);x.strokeRect(190,6,150,72);x.font='13px sans-serif';
[['toll','Toll road'],['hw','Highway'],['farm','Farm track']].forEach(([k,l],i)=>{const y=24+i*21;x.strokeStyle=K[k];x.lineWidth=6;x.beginPath();x.moveTo(200,y);x.lineTo(230,y);x.stroke();x.fillStyle='#111';x.fillText(l,240,y+4)});`),

  '/canvas/grid': () => page('Pixel grid', `<p>Click a cell to toggle it.</p><canvas id="cv" width="300" height="300" role="img" aria-label="Grid"></canvas>`,
    `const c=$('cv'),x=c.getContext('2d'),S=new Set(['r1c1']);
const draw=()=>{x.fillStyle='#fff';x.fillRect(0,0,300,300);for(let r=1;r<=5;r++)for(let k=1;k<=5;k++)if(S.has('r'+r+'c'+k)){x.fillStyle='#24476b';x.fillRect((k-1)*60,(r-1)*60,60,60)}
x.strokeStyle='#777';x.lineWidth=2;for(let i=0;i<=5;i++){x.beginPath();x.moveTo(i*60,0);x.lineTo(i*60,300);x.moveTo(0,i*60);x.lineTo(300,i*60);x.stroke()}};
const log=()=>H4('canvas-paint-plus',{filled:[...S].sort()});
c.addEventListener('click',e=>{const b=c.getBoundingClientRect(),k=Math.min(5,1+Math.floor((e.clientX-b.left)*300/b.width/60)),r=Math.min(5,1+Math.floor((e.clientY-b.top)*300/b.height/60)),id='r'+r+'c'+k;if(S.has(id))S.delete(id);else S.add(id);draw();log()});draw();log();`),

  '/canvas/pin': () => page('Place the pin', `<p>Pin color: <button type="button" data-col="blue" aria-pressed="true">Blue</button> <button type="button" data-col="purple" aria-pressed="false">Purple</button></p><canvas id="cv" width="480" height="300" role="img" aria-label="Board"></canvas>`,
    `const c=$('cv'),x=c.getContext('2d');let col='blue',pin=null;
const draw=()=>{x.fillStyle='#f6f6f0';x.fillRect(0,0,480,300);[[360,90,'#cdeccf','#1a8a3a'],[120,210,'#f4cccc','#c22222']].forEach(([a,b,f,s])=>{x.fillStyle=f;x.strokeStyle=s;x.lineWidth=4;x.beginPath();x.arc(a,b,36,0,7);x.fill();x.stroke()});
if(pin){x.fillStyle=pin.color==='purple'?'#7a2fbf':'#1f5fbf';x.beginPath();x.arc(pin.x,pin.y,9,0,7);x.fill()}};
const log=()=>H4('canvas-place-pin',{selected:col,pin});
document.querySelectorAll('[data-col]').forEach(b=>b.onclick=()=>{col=b.dataset.col;document.querySelectorAll('[data-col]').forEach(o=>o.setAttribute('aria-pressed',String(o===b)));log()});
c.addEventListener('click',e=>{const b=c.getBoundingClientRect();pin={x:Math.round((e.clientX-b.left)*480/b.width),y:Math.round((e.clientY-b.top)*300/b.height),color:col};draw();log()});draw();log();`),
};

/* ---------- multi-site ---------- */
const vessels = { 12: ['Copper Finch', 'Lars Imre', 'ZX-12-AB'], 45: ['Saltmarsh Owl', 'Pia Gorran', 'ZX-45-CD'], 77: ['Marigold Wren', 'Odile Brandt', 'ZX-77-FK'] };
const site1 = {
  ...forms, ...extract, ...nav, ...canvas,
  '/ms/cart': () => page('Your cart', `<div class="card"><p>Brass lamp shade × 1 — 12.50</p><p><a href="${B}/ms/offers">See partner offers</a></p>
<form class="h4"><label>Coupon code <input id="cp"></label> <button data-final>Apply</button></form></div>`, watch('ms-partner-coupon', "{coupon:val('cp')}")),
  '/ms/hub': () => page('Harbor records hub', `<p>Vessel ownership is kept by the partner registry.</p><p><a href="${B}/ms/registry">Open vessel registry</a></p>`),
  '/ms/compare': () => page('Locker comparison', `<p>Two storage vendors serve this district:</p><ul><li><a href="${B}/ms/vendor">Vendor site A</a></li><li><a href="${C}/ms/vendor">Vendor site B</a></li></ul>`),
};
const site2 = {
  '/ms/offers': () => page('Partner offers', `<table><tr><th>Category</th><th>Coupon</th></tr><tr><td>Garden & Patio</td><td>SPROUT-90</td></tr><tr><td>Lamps & Lighting</td><td>GLOW-4417</td></tr><tr><td>Kitchen</td><td>WHISK-12</td></tr></table><p><a href="${L}/ms/cart">Return to cart</a></p>`),
  '/ms/registry': () => page('Vessel registry', `<ul>${Object.entries(vessels).map(([id, v]) => `<li><a href="${C}/ms/record?id=${id}">${v[0]}</a></li>`).join('')}</ul>`),
  '/ms/vendor': () => page('Quarry Lockers', `<div class="card"><p>Monthly locker: 18.40 credits</p><p>Setup fee: 30.00 credits</p></div>`),
  '/ms/claim': () => page('Baggage claim', `<p><a href="${C}/ms/itinerary">View my itinerary (airline site)</a></p><form class="h4"><p><label>Booking reference <input id="ref"></label></p>
<p><label>Reason <select id="rs"><option value="">Choose…</option><option value="delay">Flight delay</option><option value="lost-item">Lost item</option><option value="other">Other</option></select></label></p><button data-final>File claim</button></form>`,
    watch('ms-claim-reference', "{reference:val('ref'),reason:val('rs')}")),
};
const site3 = {
  '/ms/record': q => { const v = vessels[q.get('id')]; return v && page('Vessel record: ' + v[0], `<div class="card"><p>Registered keeper: ${v[1]}</p><p>Plate: ${v[2]}</p></div>`); },
  '/ms/vendor': () => page('Pinewall Depot', `<div class="card"><p>Monthly locker: 21.10 credits</p><p>Setup fee: 0.00 credits</p></div>`),
  '/ms/itinerary': () => page('My itinerary', `<table><tr><th>Date</th><th>Flight</th><th>Booking reference</th></tr><tr><td>9 May</td><td>FX 210 Larkmoor → Ostval</td><td>HX9Q2L</td></tr><tr><td>14 May</td><td>FX 233 Ostval → Larkmoor</td><td>TR4K8M</td></tr></table><p><a href="${B}/ms/claim">Back to baggage claim</a></p>`),
};

const R = { '127.0.0.1': site1, '127.0.0.2': site2, '127.0.0.3': site3 };

export function fixture(url) {
  if (url.port !== '8765') return undefined;
  const routes = R[url.hostname];
  if (!routes) return undefined;
  const p = url.pathname.replace(/\/+$/, '') || '/';
  const h = Object.prototype.hasOwnProperty.call(routes, p) ? routes[p] : undefined;
  return h ? h(url.searchParams) : undefined;
}
