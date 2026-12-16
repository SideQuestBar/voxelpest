// Who is who among the visitors: a nickname and a colour each, drawn at random on the first visit and kept in this
// browser (localStorage). Both travel as one number in every state (protocol.ts's tag): two words out of the lists
// below and a colour, so nobody can be called anything that isn't in them. Never reorder the lists, only add (the
// tag has room for 64 of each kind of word and 16 colours).
// A nickname is a title and what the city is made of, its food and its traffic: "Granny Handbrake", "DJ Lángos",
// "Saint Pothole".
const TITLE = [
  'Sir', 'Lady', 'Lord', 'Count', 'Baron', 'Duke', 'Captain', 'Major', 'General', 'Admiral', 'Sergeant', 'Doctor', 'Professor', 'Agent', 'Inspector', 'Saint',
  'Comrade', 'Uncle', 'Auntie', 'Grandpa', 'Granny', 'Cousin', 'Maestro', 'Chef', 'Coach', 'Judge', 'Sheriff', 'King', 'Queen', 'Prince', 'Princess', 'Emperor',
  'Tsar', 'Sultan', 'Pharaoh', 'Don', 'Herr', 'Madame', 'Monsieur', 'Señor', 'Mister', 'DJ', 'MC', 'Chief', 'Boss', 'Big', 'Little', 'Old',
  'Baby', 'Turbo', 'Mega', 'Mini', 'Sleepy', 'Angry', 'Suspicious', 'Unlicensed', 'Retired', 'Former', 'Honorary', 'Accidental', 'Wizard', 'Ghost', 'Pirate', 'Cosmonaut',
];
const THING = [
  'Lángos', 'Kifli', 'Pogácsa', 'Fröccs', 'Pálinka', 'Gulyás', 'Paprika', 'Kürtős', 'Rétes', 'Kolbász', 'Lecsó', 'Főzelék', 'Túró', 'Zsömle', 'Dobos', 'Pörkölt',
  'Nokedli', 'Palacsinta', 'Bejgli', 'Krémes', 'Szalonna', 'Tejföl', 'Uborka', 'Pacal', 'Pothole', 'Handbrake', 'Wrong Turn', 'U-Turn', 'Roundabout', 'Speedbump', 'Red Light', 'Jaywalk',
  'Detour', 'Traffic Cone', 'Shortcut', 'Turn Signal', 'Flat Tyre', 'Backfire', 'Burnout', 'Parking Ticket', 'Night Bus', 'Tram Bell', 'Last Metro', 'Trabant', 'Ikarus', 'Combino', 'Trolley', 'Funicular',
  'Pigeon', 'Goose', 'Hedgehog', 'Vizsla', 'Puli', 'Mangalica', 'Catfish', 'Hiccup', 'Nap', 'Sneeze', 'Honk', 'Oops', 'Mayhem', 'Nonsense', 'Kaboom', 'Whoopsie',
];
// bright, apart from each other, readable on the map's greys, greens and the river
export const COLOURS = [
  '#ffc948', '#ff7a45', '#f2495c', '#ff6fb1', '#c77dff', '#8f8cff', '#4da3ff', '#35c8e8',
  '#2fd4a7', '#58d35b', '#b4dc3c', '#ffe45c', '#ff9d2e', '#e86bd9', '#7fe0ff', '#ffffff',
];

export const nameOf = (tag: number) => `${TITLE[(tag >> 6) & 63]} ${THING[tag & 63]}`;
export const colourIndex = (tag: number) => (tag >> 12) & 15;
export const colourOf = (tag: number) => COLOURS[colourIndex(tag)];

const KEY = 'voxelpest-nick';
export function randomTag() {
  const r = new Uint16Array(1);
  crypto.getRandomValues(r);
  return r[0];
}
// this visitor's: the one kept here, or a new one
export function myTag(): number {
  try {
    const v = localStorage.getItem(KEY);
    if (v !== null && /^\d{1,5}$/.test(v) && +v < 65536) return +v;
  } catch { /* no storage: a new one each visit */ }
  return keepTag(randomTag());
}
export function keepTag(tag: number) {
  try { localStorage.setItem(KEY, String(tag)); } catch { /* as above */ }
  return tag;
}
