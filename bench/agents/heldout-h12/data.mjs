import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const manifest = JSON.parse(readFileSync(new URL('./sites.json', import.meta.url)));

export const greenhouseScreening = {
  'Based in Argentina': 'I am not based in Argentina.',
  'Right to work in Argentina': 'No',
  'Visa sponsorship': 'Yes',
  'Restrictive employment agreements': 'No',
  'How did you initially hear about this job?': 'LinkedIn',
  'Guidelines for using AI in our interviewing process': 'Acknowledge/Confirm',
  'Point of Data Transfer': 'I am not currently based in the UK, EU/EEA, Australia, or Singapore and acknowledge/confirm receipt of this policy.',
  'Greenhouse Interview Recording Policy (Fraud Detection)': 'Acknowledge / Confirm',
  'Greenhouse Interview Recording Policy (Candidate Evaluation and Training)': 'I do not consent to my interview recording being used for candidate evaluation, interviewer training, and other purposes described above.',
};

const voluntaryIdentification = Object.fromEntries(['Gender', 'Race', 'Veteran status', 'Disability status']
  .map(field => [field, 'Decline to self-identify']));

export function input(site, repeat) {
  if (!Number.isInteger(repeat) || repeat < 0 || repeat > 100) throw Error('Invalid repeat number');
  if (site.queries) return site.queries[repeat % site.queries.length];
  const hash = createHash('sha256').update(`${manifest.seed}/${site.id}/${repeat}`).digest('hex');
  const code = `${hash.slice(0, 6)}${String(repeat).padStart(3, '0')}`;
  if (site.category === 'listing') {
    return {
      Title: `Synthetic linen shirt ${code}`,
      Price: String(20 + repeat),
      Category: "Women's Clothing & Shoes",
      Condition: 'Used - Good',
      Description: `Benchmark sample ${code}. This is a synthetic linen shirt listing.`,
      SKU: `H12-${code}`,
      Location: 'New York, NY',
      ZIP: '10001',
      Email: `listing-${code}@example.test`,
    };
  }
  return {
    'First Name': `Sample${String.fromCharCode(65 + Math.floor(repeat / 26), 65 + repeat % 26)}`,
    'Last Name': 'Applicant',
    Email: `applicant-${code}@example.test`,
    Phone: `202-555-${String(100 + repeat % 100).padStart(4, '0')}`,
    Country: 'United States',
    'Location (City)': 'New York, NY',
    'Current Company': 'Example Test Studio',
    'Street Address': `${100 + repeat} Example Avenue`,
    'City': 'New York',
    State: 'New York',
    'Postal Code': '10001',
    'LinkedIn URL': `https://example.test/linkedin/${code}`,
    'GitHub URL': `https://example.test/github/${code}`,
    'Portfolio URL': `https://example.test/portfolio/${code}`,
    'Cover Letter': `Synthetic application ${code} for a dry browser benchmark.`,
    ...(site.id === 'greenhouse' && { ...greenhouseScreening, ...voluntaryIdentification }),
  };
}

export function replayUrl(site, index) {
  const path = site.category === 'search' ? new URL(site.url).pathname : '/forms/' + site.id;
  return `http://127.0.0.${30 + index}:8765${path}`;
}
