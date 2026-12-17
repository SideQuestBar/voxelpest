// Address search: OSM's streets and house numbers on the map (data/addresses.json, scripts/addresses.py), fetched the
// first time the search box is used and searched here, in the page: nothing typed leaves the device.
//   "andrassy ut 22", "Andrássy 22", "22 Andrássy út", "1061 Budapest, Andrássy út 22.", "vaci u 12/a", "ulloi"
export interface Place {
  name: string;      // "Andrássy út 22" or "Andrássy út"
  note: string;      // the districts, "VI."
  x: number;         // grid metres, the scene's x and z
  z: number;
  house: boolean;    // a house number rather than the street
}

interface Street { name: string; words: string[]; note: string; x: number; z: number; houses: (string | number)[] }

// lower case, no accents, punctuation as spaces ("12/A" and "10-12" keep theirs)
export const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9/\- ]+/g, ' ').replace(/\s+/g, ' ').trim();

// what people type for a street's kind
const SHORT: Record<string, string> = { u: 'utca', krt: 'korut', rkp: 'rakpart', sgt: 'sugarut', stny: 'setany', str: 'utca', street: 'utca',
  square: 'ter', road: 'ut', bridge: 'hid' };
const NOISE = new Set(['budapest', 'bp', 'hungary', 'magyarorszag', 'szam', 'sz', 'hsz']);
const numberLike = (w: string) => /^\d+[a-z]?([/-][\da-z]+)?$/.test(w);
const houseKey = (n: string) => fold(n).replace(/[ /]/g, '');

let streets: Street[] | null = null;
let loading: Promise<boolean> | null = null;

// true once the addresses are in; false if this map has none (an older build, or offline without a saved map)
export function loadAddresses(): Promise<boolean> {
  return loading ??= fetch(new URL('data/addresses.json', document.baseURI), { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((d: { streets: [string, string, number, number, (string | number)[]][] }) => {
      streets = d.streets.map(([name, note, x, z, houses]) => ({ name, words: fold(name).replace(/-/g, ' ').split(' '), note, x, z, houses }));
      return true;
    })
    .catch(() => { loading = null; return false; });
}

export const addressesReady = () => streets !== null;
// the streets' names and middles, the longest (by house numbers) first: for the map from above (ui/mapsheet.ts)
export const streetNames = () => [...(streets ?? [])].sort((a, b) => b.houses.length - a.houses.length).map(({ name, x, z }) => ({ name, x, z }));

// how well a street's name answers the words typed: 0 no, else higher is better (the whole name, its start, any words)
function score(s: Street, q: string[]) {
  if (!q.every((w) => s.words.some((v) => v.startsWith(w)))) return 0;
  const inOrder = q.every((w, i) => s.words[i]?.startsWith(w));
  const whole = inOrder && q.every((w, i) => s.words[i] === w);
  return (whole && q.length === s.words.length ? 400 : whole ? 300 : inOrder ? 200 : 100) - s.words.length;
}

// a house on a street by the number typed: the number itself, a range that holds it ("14-20" for 16, the same side of
// the street), then numbers that start with it ("12" finds 12/A, "1" finds 10...)
function houses(s: Street, num: string, max: number): Place[] {
  const key = houseKey(num), n = parseInt(key, 10), exact: Place[] = [], range: Place[] = [], prefix: Place[] = [];
  for (let i = 0; i < s.houses.length; i += 3) {
    const label = s.houses[i] as string, k = houseKey(label);
    const p = () => ({ name: `${s.name} ${label}`, note: s.note, x: s.houses[i + 1] as number, z: s.houses[i + 2] as number, house: true });
    const r = /^(\d+)[a-z]?-(\d+)[a-z]?$/.exec(k);
    if (k === key) exact.push(p());
    else if (r && String(n) === key && n >= +r[1] && n <= +r[2] && (n - +r[1]) % 2 === 0) range.push(p());
    else if (k.startsWith(key) && prefix.length < max) prefix.push(p());
  }
  // typing "12": 12/A before 120
  prefix.sort((a, b) => +/^\d/.test(a.name.slice(s.name.length + 1 + num.length)) - +/^\d/.test(b.name.slice(s.name.length + 1 + num.length)));
  return [...exact, ...range, ...prefix];
}

export function searchAddresses(query: string, max = 8): Place[] {
  if (!streets) return [];
  let words = fold(query).split(' ').filter((w) => w && !NOISE.has(w)).map((w) => SHORT[w] ?? w);
  // "1061 Budapest, Andrássy út 22": the postcode leads
  if (words.length > 1 && /^1\d{3}$/.test(words[0])) words = words.slice(1);
  if (!words.length || words.join('').length < 2) return [];
  // the house number: the last word, or the first ("22 Andrássy út"); a number may also belong to the name
  // ("Október 6. utca"), so the words are tried as a name alone too
  const tries: [string[], string][] = [[words, '']];
  if (words.length > 1 && numberLike(words[words.length - 1])) tries.unshift([words.slice(0, -1), words[words.length - 1]]);
  else if (words.length > 1 && numberLike(words[0])) tries.unshift([words.slice(1), words[0]]);
  const out: Place[] = [], seen = new Set<string>();
  const add = (p: Place) => {
    const k = `${p.name}|${p.note}`;
    if (out.length < max && !seen.has(k)) { seen.add(k); out.push(p); }
  };
  for (const [name, num] of tries) {
    const q = name.flatMap((w) => w.split('-')).filter(Boolean);
    const hits = streets.map((s) => [score(s, q), s] as const).filter(([k]) => k > 0)
      .sort((a, b) => b[0] - a[0] || b[1].houses.length - a[1].houses.length);
    for (const [, s] of hits.slice(0, max)) {
      if (!num) { add({ name: s.name, note: s.note, x: s.x, z: s.z, house: false }); continue; }
      const hs = houses(s, num, max);
      // one street: its matching numbers; several: the best of each, so every street shows
      for (const h of hits.length === 1 ? hs : hs.slice(0, 2)) add(h);
    }
    // a number OSM doesn't have: the street itself
    if (num && !out.length) for (const [, s] of hits.slice(0, max)) add({ name: s.name, note: s.note, x: s.x, z: s.z, house: false });
  }
  return out;
}
