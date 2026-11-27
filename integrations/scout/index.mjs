// Scout ApplyProfile and StandingAnswers enter here. The result is flat /v1/do data.
const yesNo = value => value === 'yes' ? 'Yes' : value === 'no' ? 'No' : undefined;
const sources = {
  job_board: 'Job board', company_site: 'Company website', referral: 'Referral',
  recruiter: 'Recruiter', social_media: 'Social media', other: 'Other',
};
const text = value => typeof value === 'string' && value.trim() ? value.trim() : undefined;

export function fromScoutProfile(profile, { standingAnswers = {}, workCountry, resumeFixture } = {}) {
  if (!profile || typeof profile !== 'object') throw TypeError('Provide a Scout ApplyProfile.');
  const ask = new Set(profile.askEachTime);
  const withheld = (...keys) => keys.some(key => ask.has(key) || ask.has(key.split('.')[0]));
  const values = {};
  function put(key, value, ...sources) {
    if (withheld(...sources) || value === undefined) return;
    const normalized = typeof value === 'string' ? text(value) : value;
    if (normalized !== undefined) values[key] = normalized;
  }
  const { address = {}, links = {}, workAuth = {} } = profile;
  const city = text(profile.city) ?? text(address.city);
  const state = text(profile.state) ?? text(address.state);
  const country = text(address.country);
  const full = [text(profile.firstName), text(profile.lastName)].filter(Boolean);
  put('first', profile.firstName, 'firstName');
  put('last', profile.lastName, 'lastName');
  if (full.length === 2) put('full', full.join(' '), 'fullName', 'firstName', 'lastName');
  put('email', profile.email, 'email');
  put('phone', profile.phone, 'phone');
  put('city', city, 'city', 'address.city');
  put('state', state, 'state', 'address.state');
  put('country', country, 'country', 'address.country');
  put('postal', address.postalCode, 'postalCode', 'address.postalCode');
  const location = [city, state, country].filter(Boolean).join(', ');
  put('location', location, 'location', 'city', 'state', 'country',
    'address.city', 'address.state', 'address.country');
  put('linkedin', links.linkedin, 'linkedin', 'links.linkedin');
  put('github', links.github, 'github', 'links.github');
  put('website', text(links.website) ?? links.portfolio, 'website', 'links.website',
    ...(text(links.website) ? [] : ['portfolio', 'links.portfolio']));
  const company = text(profile.currentEmployer) ??
    text(profile.experience?.find(job => job.current === 'yes')?.company);
  put('company', company, 'currentEmployer', 'company', ...(text(profile.currentEmployer) ? [] : ['experience']));
  put('cover', profile.coverLetter, 'coverLetter');
  put('salary', profile.salaryExpectation, 'salaryExpectation');
  put('availability', text(profile.earliestStart) ?? profile.noticePeriod, 'earliestStart',
    ...(text(profile.earliestStart) ? [] : ['noticePeriod']));
  if (Number.isFinite(profile.yearsExperience) && profile.yearsExperience >= 0) {
    put('years', profile.yearsExperience, 'yearsExperience');
  }
  // These Scout fields are US-specific. The caller must establish the question's jurisdiction.
  if (workCountry === 'US') {
    put('authorized', yesNo(workAuth.authorizedUS), 'authorizedUS', 'workAuth.authorizedUS');
    put('sponsor', yesNo(workAuth.needsSponsorship), 'needsSponsorship', 'workAuth.needsSponsorship');
  }
  put('relocate', yesNo(standingAnswers['standing:willingToRelocate']), 'willingToRelocate');
  const source = standingAnswers['standing:heardAbout'];
  if (source !== 'ask_each_time') put('source', Object.hasOwn(sources, source) ? sources[source] : profile.heardAbout, 'heardAbout');
  const consent = standingAnswers['standing:privacyConsent'];
  if (consent === 'yes' || consent === 'no') put('consent', consent === 'yes', 'privacyConsent');
  if (resumeFixture !== undefined && resumeFixture !== 'anorha-test.pdf') throw Error('Use the fc synthetic résumé fixture.');
  put('resume', resumeFixture, 'resume');
  return values;
}

// Scout's FoundQuestion input. Scout assigns question keys and filters routine questions.
export function toScoutQuestions(needs) {
  const seen = new Set();
  const questions = [];
  for (const need of needs) {
    const raw = typeof need === 'string' ? need : need?.field;
    const prompt = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
    const key = prompt.toLowerCase();
    if (!prompt || seen.has(key)) continue;
    seen.add(key);
    questions.push({ prompt, required: 'yes' });
  }
  return questions;
}
