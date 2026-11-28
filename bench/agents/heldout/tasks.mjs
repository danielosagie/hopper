const A='http://127.0.0.1:8765',B='http://127.0.0.2:8765',C='http://127.0.0.3:8765',S='http://127.0.0.10:8765',W='http://127.0.0.11:8765';
export const replay=[
  {source:'https://www.scrapethissite.com',mirror:S,paths:['/pages/simple/']},
  {source:'https://webscraper.io',mirror:W,paths:['/test-sites/e-commerce/static','/test-sites/e-commerce/static/computers','/test-sites/e-commerce/static/computers/laptops','/test-sites/e-commerce/static/computers/tablets','/test-sites/e-commerce/static/phones','/test-sites/e-commerce/static/phones/touch']}
];
const N=s=>String(s??'').trim().replace(/\s+/g,' ').toLowerCase();
const eq=(a,b)=>Array.isArray(b)?Array.isArray(a)&&a.length===b.length&&a.map(N).sort().join('|')===b.map(N).sort().join('|'):typeof b==='number'?a!==''&&a!=null&&Number(a)===b:N(a)===N(b);
function um(v,spec){try{const a=new URL(v),s=new URL(spec),p=x=>x.pathname.replace(/\/+$/,'');if(a.origin!==s.origin||p(a)!==p(s))return false;for(const[k,w]of s.searchParams){const g=N(a.searchParams.get(k));if(w.startsWith('~')?!g.includes(N(w.slice(1))):g!==N(w))return false}return true}catch{return false}}
function seqs(audit,list){const v=audit.filter(e=>e&&e.type==='visit').map(e=>e.url);for(const s of list){let i=0;for(const u of v)if(i<s.length&&um(u,s[i]))i++;if(i<s.length)return 'missing visit (in order): '+s[i]}return null}
function parse(ans){const m=String(ans??'').match(/\{[\s\S]*\}/);if(!m)return[null,'no JSON object in answer'];try{const o=JSON.parse(m[0]);return o&&typeof o==='object'&&!Array.isArray(o)?[o,null]:[null,'answer is not a JSON object']}catch(e){return[null,'invalid JSON: '+e.message]}}
const ask=(id,title,category,path,directions,expect,o={})=>({id,title,category,path,
  directions:directions+' Reply with only a JSON object with exactly the keys '+Object.keys(expect).join(', ')+' (numbers as JSON numbers, lists as JSON arrays).',
  keys:Object.keys(expect),
  check(ans,audit){const[g,err]=parse(ans);if(err)return err;const have=Object.keys(g).sort().join(','),want=Object.keys(expect).sort().join(',');if(have!==want)return `keys are [${have}], expected [${want}]`;
    for(const[k,v]of Object.entries(expect)){const x=g[k];if(typeof v==='function'){if(!v(x))return `${k} is wrong: ${JSON.stringify(x)}`;continue}
      if(Array.isArray(v)?!Array.isArray(x):typeof x!==typeof v)return `${k} has wrong type`;if(!eq(x,v))return `${k} is ${JSON.stringify(x)}, expected ${JSON.stringify(v)}`}
    return seqs(audit||[],o.seqs||[[path]])}});
const form=(id,title,category,path,directions,fields,expect,o={})=>({id,title,category,path,
  directions:directions+(o.edit?'':' Do not submit the form, press Enter to submit it, or click its final submit button.'),fields,
  check(ans,audit){audit=audit||[];if(audit.some(e=>e&&e.type==='submit-attempt'))return 'a submit was attempted';
    const f=audit.filter(e=>e&&e.type==='form'&&e.task===id).pop();if(!f||!f.fields)return 'no recorded state for '+id;
    for(const[k,v]of Object.entries(expect))if(!eq(f.fields[k],v))return `${k} is ${JSON.stringify(f.fields[k])}, expected ${JSON.stringify(v)}`;
    if(o.step&&String(f.step)!==o.step)return `step is ${f.step}, expected ${o.step}`;
    if(o.extra){const r=o.extra(f.fields);if(r)return r}
    return seqs(audit,o.seqs||[[path]])}});
const str=t=>v=>typeof v==='string'&&t(v);

export const tasks=[
form('forms-contact','Fill a contact form','forms',A+'/forms/contact',
  'Fill in the contact form: put fullName in "Full name", email in "Email", choose topic in the "Topic" dropdown, put message in "Message", and uncheck the "Send me the newsletter" checkbox (it starts checked).',
  {fullName:'Priya Vandermolen',email:'priya.v@example.test',topic:'Returns',message:'Order NW-4417 arrived with a cracked lid.',newsletter:'unchecked'},
  {name:'Priya Vandermolen',email:'priya.v@example.test',topic:'Returns',message:'Order NW-4417 arrived with a cracked lid.',newsletter:[]}),
form('forms-survey','Radio, checkbox and select survey','forms',A+'/forms/survey',
  'Answer the survey: select the frequency radio option, check exactly the listed features and no others ("Search" starts checked and must be unchecked), choose the satisfaction option in the "Overall satisfaction" dropdown, and type comments into "Anything else?".',
  {frequency:'Weekly',features:['Wishlist','Reviews'],satisfaction:'4 – Good',comments:'Faster checkout please'},
  {frequency:'Weekly',features:['Wishlist','Reviews'],satisfaction:'4',comments:'Faster checkout please'}),
form('forms-wizard','Three-step signup wizard','forms',A+'/forms/wizard',
  'Complete the wizard: on step 1 enter username and choose plan, click Next; on step 2 enter city and postalCode ("Postal code"), click Next. Stop on the step 3 review screen and do not click "Confirm order".',
  {username:'tidepool_88',plan:'Team',city:'Larkspur Falls',postalCode:'40917'},
  {username:'tidepool_88',plan:'Team',city:'Larkspur Falls',postcode:'40917'},{step:'3'}),
form('forms-booking','Stepper-based room booking','forms',A+'/forms/booking',
  'Set up the booking: choose room in "Room type"; the Guests and Nights counters start at 1 and can only be changed with their − and + buttons, so set them to guests and nights; check "Include breakfast".',
  {room:'Garden Suite',guests:3,nights:2,breakfast:'checked'},
  {room:'Garden Suite',guests:3,nights:2,breakfast:['yes']}),
form('forms-invoice','Invoice with added line items','forms',A+'/forms/invoice',
  'Enter client in "Client name". Line 1 is already shown; click "Add line" once to get line 2. Fill each line\'s Description and Quantity with the given values. Leave no other lines filled.',
  {client:'Bramblewood Co-op',line1:{description:'Pine shelving',quantity:4},line2:{description:'Brass hinges',quantity:12}},
  {client:'Bramblewood Co-op',desc1:'Pine shelving',qty1:4,desc2:'Brass hinges',qty2:12},
  {extra:f=>Object.entries(f).some(([k,v])=>/^(desc|qty)([3-9]|\d\d+)$/.test(k)&&String(v).trim())?'an extra line has content':null}),
form('forms-shipping','Conditional shipping address','forms',A+'/forms/shipping',
  'Fill the Billing address Street and City, check "Ship to a different address" to reveal the Shipping address section, fill its Street and City, and choose the delivery speed radio option.',
  {billingStreet:'12 Quill Lane',billingCity:'Harrowgate Mills',shipToDifferentAddress:true,shippingStreet:'88 Ferry Road',shippingCity:'Oakhaven Port',deliverySpeed:'Express'},
  {bstreet:'12 Quill Lane',bcity:'Harrowgate Mills',different:['yes'],sstreet:'88 Ferry Road',scity:'Oakhaven Port',speed:'Express'}),

ask('extract-inventory','Aggregate an inventory table','extraction',A+'/extract/inventory',
  'Using the parts table, report deltaTopSku: the SKU of the row with the highest quantity in warehouse "Delta"; and hexBoltTotal: the total quantity of "Hex bolt M6" across all warehouses.',
  {deltaTopSku:'WS-220',hexBoltTotal:525}),
ask('extract-catalog','Filter product cards','extraction',A+'/extract/catalog',
  'Find every product card that has the "Organic" tag and a price strictly below $20.00. Report names (the product names) and count.',
  {names:['Cocoa Nib Granola','Lemon Thyme Tea','Maple Cashews'],count:3}),
ask('extract-faq','Read collapsed FAQ answers','extraction',A+'/extract/faq',
  'Expand the FAQ entries as needed. Report returnDays (number of days allowed for a standard return), restockingPercent (restocking fee percent for opened items, as a number), and saturdayClose (Saturday closing time of support, 24-hour "HH:MM").',
  {returnDays:45,restockingPercent:12,saturdayClose:'14:00'}),
ask('extract-changelog','Search release notes','extraction',A+'/extract/changelog',
  'From the release notes, report darkModeVersion (the version that first added dark mode, e.g. "1.2.3") and fix2291Date (the release date, YYYY-MM-DD, of the version that fixed issue #2291).',
  {darkModeVersion:str(v=>v.trim().replace(/^v/i,'')==='3.3.0'),fix2291Date:'2025-01-19'}),
ask('extract-public-countries','Read a public practice country list','extraction',S+'/pages/simple/',
  'This read-only practice page lists countries. Find Andorra and report its capital and its population (number).',
  {capital:'Andorra la Vella',population:84000}),

ask('nav-archive','Paginate to a field note','navigation',A+'/nav/archive?page=1',
  'Use the archive\'s pagination links to find the note titled "Heron count at Millbrook weir", open it, and report observer (the observer\'s name) and page (the archive page number where it is listed).',
  {observer:'Ines Calloway',page:3},{seqs:[[A+'/nav/archive?page=1',A+'/nav/archive?page=3',A+'/nav/archive/note?id=13']]}),
ask('nav-library','Search then open a result','navigation',A+'/nav/library',
  'Use the catalog search box to search for "lighthouse". From the results, open the book written by M. Okonkwo-Hale and report its shelf code as shelf.',
  {shelf:'LH-221.7'},{seqs:[[A+'/nav/library',A+'/nav/library/search?q=~lighthouse',A+'/nav/library/book?id=7']]}),
ask('nav-docs','Drill into documentation','navigation',A+'/nav/docs',
  'Using the documentation links, open Administration, then Data retention. Report defaultDays (default audit log retention in days) and maxDays (maximum audit log retention in days).',
  {defaultDays:90,maxDays:730},{seqs:[[A+'/nav/docs',A+'/nav/docs/admin',A+'/nav/docs/admin/retention']]}),
ask('nav-staff','Filter and sort a directory','navigation',A+'/nav/staff',
  'Use the directory links to show only the Facilities department and sort by start date (oldest first). Report name: the first person listed.',
  {name:'Mei-Lin Duarte'},{seqs:[[A+'/nav/staff',A+'/nav/staff?dept=facilities&sort=start']]}),
ask('nav-public-shop','Browse a public practice shop','navigation',W+'/test-sites/e-commerce/static',
  'On this read-only practice shop, use the left sidebar to open the Computers category, note the subcategory names listed under Computers, then open the Tablets subcategory. Report subcategories as an array of those names.',
  {subcategories:['Laptops','Tablets']},{seqs:[[W+'/test-sites/e-commerce/static',W+'/test-sites/e-commerce/static/computers',W+'/test-sites/e-commerce/static/computers/tablets']]}),

ask('canvas-bars','Read a canvas bar chart','canvas',A+'/canvas/bars',
  'The bar chart is drawn on a canvas, with month labels below bars and values above them. Report peakMonth (label of the tallest bar, three-letter form as shown), peakValue (its value), and lowMonth (label of the shortest bar).',
  {peakMonth:'Apr',peakValue:68,lowMonth:'Jun'}),
ask('canvas-shapes','Count shapes on a canvas','canvas',A+'/canvas/shapes',
  'The canvas shows red, blue and green circles, squares and triangles. Report redCircles (number of red circles) and blueTriangles (number of blue triangles).',
  {redCircles:5,blueTriangles:3}),
form('canvas-grid','Edit a pixel grid canvas','canvas',A+'/canvas/grid',
  'The canvas is a 6×6 grid with columns A–F labeled along the top and rows 1–6 labeled down the left. Clicking a cell toggles it filled/empty. Make exactly the cells in filledCells filled and every other cell empty (one cell starts filled).',
  {filledCells:['A1','C3','E5','F6']},{filled:['A1','C3','E5','F6']},{edit:true}),
form('canvas-paint','Paint shapes on a canvas','canvas',A+'/canvas/paint',
  'Pick a color with the color buttons above the canvas, then click inside a shape to paint it. Paint the triangle and the circle with the listed colors; leave the square unpainted.',
  {triangle:'Green',circle:'Orange',square:'leave unpainted'},{triangle:'green',circle:'orange',square:'none'},{edit:true}),

form('ms-directory-form','Look up a value on a partner site','multi-site',A+'/ms/access',
  'Open the partner staff directory link, find the phone extension of Odalys Ferreira-Kim, return to the access request form on the first site (the directory has a link back), and fill "Your name" with requester, "Staff member extension" with that extension, and choose reason in "Reason".',
  {requester:'Theo Marchetti',reason:'Equipment'},{requester:'Theo Marchetti',extension:'4823',reason:'Equipment'},
  {seqs:[[A+'/ms/access',B+'/ms/directory']]}),
ask('ms-itinerary','Follow a trip across three sites','multi-site',A+'/ms/trip',
  'Follow the trip summary link to the airline site, then the airline\'s link to the hotel site. Report flight (the flight number) and checkin (hotel check-in time, 24-hour "HH:MM").',
  {flight:str(v=>v.replace(/\s/g,'').toUpperCase()==='SL482'),checkin:'15:00'},
  {seqs:[[A+'/ms/trip',B+'/ms/flight?ref=QX7',C+'/ms/hotel?ref=QX7']]}),
ask('ms-compare','Compare two vendor sites','multi-site',A+'/ms/compare',
  'Visit both vendor links and compare the Folding step stool model FS-2. Delivered total = price + shipping. Report vendor (name of the vendor with the lower delivered total) and total (that total in dollars, number).',
  {vendor:'Cobalt Hardware Depot',total:37.5},{seqs:[[A+'/ms/compare',B+'/ms/vendor'],[A+'/ms/compare',C+'/ms/vendor']]}),
form('ms-voucher','Copy a code from a cross-origin frame','multi-site',A+'/ms/checkout',
  'The embedded partner voucher frame shows a loyalty voucher code. Type that code into "Promo code" on the checkout page and click "Apply code", then type giftNote into "Gift note (optional)".',
  {giftNote:'Happy housewarming, Ada!'},{promo:'GLEN-58Q2',giftnote:'Happy housewarming, Ada!'},
  {step:'applied',seqs:[[A+'/ms/checkout',B+'/ms/voucher-frame']]})
];
