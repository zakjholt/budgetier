// Address suggestions while typing a home's address, from Photon: komoot's
// free search over OpenStreetMap, which needs no account or key. What's typed
// in the address box is sent there; nothing else is. Only US house addresses
// are asked for, since RentCast covers the US.
import { Capacitor, CapacitorHttp } from '@capacitor/core';

export const PHOTON_API = 'https://photon.komoot.io/api/';

export type Suggestion = { label: string; detail: string };
/** Answers Photon's search for some typed text. */
export type SearchTransport = (text: string) => Promise<unknown>;

let transportOverride: SearchTransport | null = null;

/** For tests: answer Photon's requests without the network. */
export function setSearchTransportForTests(transport: SearchTransport | null) {
  transportOverride = transport;
}

const STATES: Record<string, string> = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT',
  delaware: 'DE', 'district of columbia': 'DC', florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL',
  indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD',
  massachusetts: 'MA', michigan: 'MI', minnesota: 'MN', mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE',
  nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC',
  'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI',
  'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA',
  washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY', 'puerto rico': 'PR',
};

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Photon's answer as addresses in the form RentCast reads: "12 Oak St, Austin, TX 78701". */
export function toSuggestions(body: unknown): Suggestion[] {
  const features = (body as { features?: Array<{ properties?: Record<string, unknown> }> } | null)?.features;
  if (!Array.isArray(features)) return [];
  const seen = new Set<string>();
  const out: Suggestion[] = [];
  for (const f of features) {
    const p = f.properties ?? {};
    const number = text(p.housenumber);
    const street = text(p.street) || (number ? text(p.name) : '');
    const city = text(p.city) || text(p.town) || text(p.village) || text(p.locality) || text(p.district) || text(p.county);
    const stateName = text(p.state);
    const state = STATES[stateName.toLowerCase()] ?? stateName;
    const zip = text(p.postcode).split(/[;,]/)[0]?.trim() ?? '';
    if (!number || !street || !city || !state) continue;
    const label = `${number} ${street}, ${city}, ${state}${zip ? ` ${zip}` : ''}`;
    if (seen.has(label)) continue;
    seen.add(label);
    out.push({ label, detail: [text(p.county), text(p.country)].filter(Boolean).join(', ') });
  }
  return out;
}

/** Whether typed text is worth searching for: a house number and the start of a street. */
export function worthSearching(typed: string) {
  return /\d/.test(typed) && typed.trim().length >= 5;
}

async function fetchJson(url: string): Promise<unknown> {
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.request({ url, method: 'GET', headers: { accept: 'application/json' } });
    return typeof res.data === 'string' ? JSON.parse(res.data || 'null') : res.data;
  }
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  return res.ok ? res.json() : null;
}

/** Addresses that start like the typed text. Empty when there's nothing to suggest or the search fails. */
export async function suggestAddresses(typed: string): Promise<Suggestion[]> {
  if (!worthSearching(typed)) return [];
  try {
    if (transportOverride) return toSuggestions(await transportOverride(typed.trim()));
    const params = new URLSearchParams({ q: typed.trim(), limit: '8', lang: 'en', layer: 'house', countrycode: 'us' });
    return toSuggestions(await fetchJson(`${PHOTON_API}?${params}`)).slice(0, 5);
  } catch {
    return [];
  }
}
