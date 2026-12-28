/**
 * Build 1,000 specific Ransom prompts.
 */
import fs from 'node:fs';

const PEOPLE = [
  'Bernie Sanders', 'Taylor Swift', 'Elon Musk', 'Gordon Ramsay', 'your landlord',
  'the Pope', 'Shrek', 'a raccoon', 'your dentist', 'Martha Stewart',
  'Joe Rogan', 'Oprah', 'a mall Santa', 'your HOA president', 'Danny DeVito',
  'a divorced dad', 'the IRS', 'a Victorian ghost', 'Guy Fieri', 'your ex',
  'a Florida man', 'the HR department', 'a medieval knight', 'MrBeast',
  'a Costco sample lady', 'your group chat', 'a cursed doll', 'the moon',
  'a golden retriever', 'your therapist', 'a mall cop', 'the Easter Bunny',
  'a retired wrestler', 'your future self', 'a pirate', 'the night janitor',
];

const BODY = [
  'nipples', 'knees', 'eyebrows', 'tonsils', 'wisdom teeth', 'pinky toes',
  'earlobes', 'belly button', 'nostrils', 'elbows', 'tailbone', 'cuticles',
  'kneecaps', 'dimples', 'wisdom teeth', 'funny bone', 'Achilles heel',
];

const PLACES = [
  'Costco', 'the DMV', 'a haunted Arby\'s', 'your group chat', 'IKEA',
  'a wedding', 'the Vatican', 'a Florida Walmart', 'your childhood bedroom',
  'a timeshare presentation', 'the group project', 'a silent retreat',
  'a Spirit Halloween', 'the comments section', 'a church potluck',
  'an escape room', 'a gender reveal', 'the lost and found',
];

const FOODS = [
  'gas station sushi', 'wedding cake', 'a single grape', 'forbidden lasagna',
  'unmarked leftovers', 'a haunted burrito', 'plain oatmeal', 'lobster',
  'gas station sushi', 'a lukewarm Hot Pocket', 'airport hummus', 'fondue',
];

const OBJECTS = [
  'Roomba', 'toaster', 'Crocs', 'fanny pack', 'air fryer', 'standing desk',
  'ring light', 'crypto wallet', 'emotional support water bottle', 'label maker',
];

const PERSON_TEMPLATES = [
  (p) => `What does ${p} believe in?`,
  (p) => `Write ${p}'s official campaign slogan.`,
  (p) => `What is ${p} hiding in the garage?`,
  (p) => `Give ${p} a new middle name.`,
  (p) => `What would ${p} yell during a fire drill?`,
  (p) => `Describe ${p}'s secret second job.`,
  (p) => `What is written on ${p}'s tombstone?`,
  (p) => `Pitch a reality show starring ${p}.`,
  (p) => `What does ${p} whisper to a houseplant at 3am?`,
  (p) => `Write the first line of ${p}'s memoir.`,
  (p) => `What is ${p}'s villain origin story?`,
  (p) => `Write ${p}'s dating profile headline.`,
  (p) => `What would ${p} bring to a potluck and why is it a threat?`,
  (p) => `Invent a holiday that only ${p} celebrates.`,
];

const BODY_TEMPLATES = [
  (b) => `Describe to your doctor the issue you're having where your ${b} won't stop growing.`,
  (b) => `Write a warning label for your ${b}.`,
  (b) => `Your ${b} just unionized. What are their demands?`,
  (b) => `Invent a medical condition that only affects your ${b}.`,
  (b) => `What did your ${b} do at the company picnic?`,
  (b) => `Your ${b} started a podcast. What is episode one about?`,
  (b) => `Write the Yelp review your ${b} would leave for your life choices.`,
];

const PLACE_TEMPLATES = [
  (pl) => `Leave a one-star Yelp review for ${pl}.`,
  (pl) => `What is the secret menu item at ${pl}?`,
  (pl) => `You got trapped overnight in ${pl}. What happened?`,
  (pl) => `Write the employee handbook for ${pl}.`,
  (pl) => `What is the forbidden ritual of ${pl}?`,
  (pl) => `Pitch a tourism slogan for ${pl}.`,
];

const FOOD_TEMPLATES = [
  (f) => `Write a luxury ad for ${f}.`,
  (f) => `What happens if you microwave ${f} for nine minutes?`,
  (f) => `Confess why you keep ${f} under your bed.`,
  (f) => `Write the tasting notes for ${f} like a wine critic.`,
];

const OBJECT_TEMPLATES = [
  (o) => `Write a breakup text from a haunted ${o}.`,
  (o) => `What is the ${o} planning while you sleep?`,
  (o) => `Give the ${o} a TED Talk title.`,
];

const ONE_OFFS = [
  'What should a raccoon demand in a hostage negotiation?',
  'Write the terms of service for your situationship.',
  'Explain Bitcoin to a medieval peasant using only threats.',
  'What is the real reason birds stare at you?',
  'Invent a new Olympic sport for people who hate cardio.',
  'What does the moon actually want from us?',
  'Describe the plot of a movie that is just a guy eating soup.',
  'Write a prayer for people whose WiFi is buffering.',
  'What would you say if a horse asked to speak to your manager?',
  'Give dating advice as if you are a cursed Victorian doll.',
  'Write the apology note after eating your roommate\'s labeled yogurt.',
  'What is the worst thing to hear from a dentist mid-procedure?',
  'Pitch a perfume that smells like a closed Apple Store.',
  'Write a ransom note, but you are the one being ransomed.',
  'Explain your job to a golden retriever.',
  'What belongs in a time capsule from 2026 that will confuse aliens?',
  'Write a lullaby for a baby who already pays taxes.',
  'What is the group chat named after the incident?',
  'Write a fortune cookie that ruins someone\'s afternoon.',
  'Invent a law that would make airports slightly worse.',
];

const prompts = [];
const seen = new Set();

function add(text) {
  const clean = String(text).replace(/\s+/g, ' ').trim();
  if (!clean || seen.has(clean.toLowerCase())) return false;
  seen.add(clean.toLowerCase());
  prompts.push(clean);
  return true;
}

add('What does Bernie Sanders believe in?');
add('Describe to your doctor the issue you\'re having where your nipples won\'t stop growing.');
ONE_OFFS.forEach(add);

for (const person of PEOPLE) {
  for (const template of PERSON_TEMPLATES) add(template(person));
}
for (const body of BODY) {
  for (const template of BODY_TEMPLATES) add(template(body));
}
for (const place of PLACES) {
  for (const template of PLACE_TEMPLATES) add(template(place));
}
for (const food of FOODS) {
  for (const template of FOOD_TEMPLATES) add(template(food));
}
for (const object of OBJECTS) {
  for (const template of OBJECT_TEMPLATES) add(template(object));
}

const extras = [
  (p, pl) => `If ${p} opened a restaurant inside ${pl}, what would the health inspector write down?`,
  (p, f) => `Write ${p}'s honest review of ${f}.`,
  (p, b) => `What did ${p} say when your ${b} started glowing?`,
  (pl, f) => `You found ${f} in the lost and found at ${pl}. Write the incident report.`,
  (p, o) => `${p} is legally married to a ${o}. Write the vows.`,
];

let i = 0;
while (prompts.length < 1000) {
  const person = PEOPLE[i % PEOPLE.length];
  const place = PLACES[i % PLACES.length];
  const food = FOODS[i % FOODS.length];
  const body = BODY[i % BODY.length];
  const object = OBJECTS[i % OBJECTS.length];
  const extra = extras[i % extras.length];
  if (i % extras.length === 3) add(extra(place, food));
  else if (i % extras.length === 0) add(extra(person, place));
  else if (i % extras.length === 1) add(extra(person, food));
  else if (i % extras.length === 2) add(extra(person, body));
  else add(extra(person, object));
  add(`Be brutally specific: ${PERSON_TEMPLATES[i % PERSON_TEMPLATES.length](person)}`);
  i += 1;
  if (i > 5000) break;
}

if (prompts.length < 1000) {
  throw new Error(`Only generated ${prompts.length} prompts`);
}

const out = prompts.slice(0, 1000);
fs.writeFileSync(new URL('../lib/ransom-prompts.json', import.meta.url), `${JSON.stringify(out, null, 2)}\n`);
console.log(`wrote ${out.length} unique prompts`);
