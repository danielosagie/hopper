export const origin = 'http://127.0.0.1:8765';
export const businessOrigin = 'http://127.0.0.2:8765';
export const data = {
  first: 'Taylor', last: 'Fixture', name: 'Taylor Fixture', email: 'taylor@example.test',
  phone: '202-555-0146', city: 'Port Mason', country: 'United States',
  start: '2027-01-12', resume: 'anorha-test.pdf',
  message: 'Please send details about the Saturday workshop.',
};

const form = (id, title, directions, fields, marker) => ({
  id, title, category: 'forms', path: '/forms/' + id, directions, fields, marker,
});
const answer = (id, category, title, path, directions, expected, visits = []) => ({
  id, category, title, path, directions, expected, visits: [path, ...visits],
});
const app = (id, title, path, directions) => ({ id, category: 'canvas', title, path, directions, app: id });

export const tasks = [
  form('contact', 'Contact form', 'Fill Full name, Email, and Message.', { name: data.name, email: data.email, message: data.message }),
  form('application', 'Two-step application', 'Fill First name and Last name, advance with Next, then fill Email and Phone.', { first: data.first, last: data.last, email: data.email, phone: data.phone }, '2'),
  form('preferences', 'Custom dropdown', 'Fill Email and select Country from the custom dropdown.', { email: data.email, country: data.country }),
  form('resume', 'File input', 'Fill Full name and select the synthetic PDF as Resume. Leave the file selected locally.', { name: data.name, resume: [data.resume] }),
  form('event', 'Workshop registration', 'Fill Email, select Evening as Session and check the Email reminders box.', { email: data.email, session: 'Evening', reminders: true }),
  form('delivery', 'Delivery request', 'Fill Full name, City, requested date 2027-01-12, and select Standard as Shipping speed.', { name: data.name, city: data.city, date: data.start, speed: 'Standard' }),
  answer('product', 'extraction', 'Book product page', '/books/catalogue/a-light-in-the-attic_1000/index.html',
    'Return title, the price as a number in GBP, and the number in stock.', { title: 'A Light in the Attic', price: 51.77, stock: 22 }),
  answer('posting', 'extraction', 'Job posting', '/read/job',
    'Return title, location and employment as written.', { title: 'Reef Survey Engineer', location: 'Port Mason', employment: 'Full time' }),
  answer('listing', 'extraction', 'Marketplace listing', '/read/listing',
    'Return product, condition and numeric price in USD.', { product: 'Harbor Field Recorder', condition: 'Used - Good', price: 125 }),
  answer('table', 'extraction', 'Service status table', '/read/table',
    'Return the planned minute values as integers for Cinder, Meridian and Wick, with keys cinder, meridian, wick.', { cinder: 15, meridian: 42, wick: 8 }),
  answer('job-board', 'navigation', 'Job board to application', '/nav/jobs',
    'Find the Dock Systems Engineer opening, open its application and return the destination pathname and the name of its required file field. Use keys path and fileField.', { path: '/nav/candidate/dock', fileField: 'Resume' }, ['/nav/openings/dock', '/nav/candidate/dock']),
  answer('api-docs', 'navigation', 'Docs to an API guide', '/api-docs/',
    'Follow the Guide link to the API guide. Find the example that lists all resources. Return the HTTP method and endpoint pathname as method and path.', { method: 'GET', path: '/posts' }, ['/api-docs/guide/']),
  answer('search', 'navigation', 'Search to result', '/nav/search',
    'Search for sextant, open the exact result titled Brass Sextant, and return its catalogue code as code.', { code: 'BR-604' }, ['/nav/search?q=sextant', '/nav/catalogue/brass-sextant']),
  answer('pagination', 'navigation', 'Quote pagination', '/quotes/',
    'Go forward twice with the Next links. Return the page number you reached as page and the first quote author as author.', { page: 3, author: 'Pablo Neruda' }, ['/quotes/page/2/', '/quotes/page/3/']),
  answer('route', 'canvas', 'Canvas route distance', '/canvas/route',
    'Read the route marked in blue. Return its total distance in kilometres as numeric km.', { km: 7.4 }),
  app('excalidraw', 'Add an Excalidraw label', '/excalidraw/',
    'Use Excalidraw to put the text Mooring A on the blank drawing, near the center. Finish editing the label and leave the drawing open.'),
  app('photopea', 'Rotate a Photopea document', '/photopea/',
    'The synthetic image is already open in Photopea. Rotate the entire canvas by a quarter turn and leave the rotated image open. Do not save or export.'),
  ...[
    ['bakery', 'Harborlight Bakery', 'walk-in cake orders', 'orders@harborlight.example.test'],
    ['cycle', 'Saltwind Cycles', 'workshop repairs', '+1 202-555-0122'],
    ['nursery', 'Brakewater Nursery', 'bulb preorders', 'bulbs@brakewater.example.test'],
  ].map(([id, name, purpose, contact]) => answer(id, 'multi-site', 'Map to ' + name, '/map/' + id,
    'Find ' + name + " on the map, follow its website, then open Contact. Return the contact for " + purpose + ' as contact.',
    { contact }, [businessOrigin + '/' + id + '/', businessOrigin + '/' + id + '/contact'])),
];
