/**
 * From the name a company used to bear to what it is called today. The state
 * register only knows the current name: "Orpea" gives namesakes, never EMEIS.
 * The official gazette keeps each announcement under the name of its day.
 *
 * Sales are left out: they also quote the seller, who would inherit the
 * buyer's name.
 */
import { nameWords, profileOf } from './register.js';

export const GAZETTE = { nom: 'BODACC - Bulletin officiel des annonces civiles et commerciales', url: 'https://www.bodacc.fr' };
const RECORDS = 'https://bodacc-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/annonces-commerciales/records';
const FAMILIES = ['modification', 'creation', 'dpc', 'collective', 'radiation'];
const GROUPS_READ = 100;
const CANDIDATES = 3;
const FOUND_AT_MOST = 2;
/** One lone announcement is more often a typing error than a name. */
const ANNOUNCEMENTS_AT_LEAST = 2;
const NINE_DIGITS = /^\d{9}$/;

const sameName = (a, b) => nameWords(a).join(' ') === nameWords(b).join(' ');

/** The companies the gazette published under exactly this name, most published first. */
async function publishedAs(name, { fetch: doFetch = globalThis.fetch, userAgent } = {}) {
	const query = new URLSearchParams({
		select: 'count(*) as n, max(dateparution) as last',
		where: `commercant like "${nameWords(name).join(' ')}" and familleavis in (${FAMILIES.map((f) => `"${f}"`).join(',')})`,
		group_by: 'registre,commercant',
		order_by: 'n desc',
		limit: String(GROUPS_READ)
	});
	const response = await doFetch(`${RECORDS}?${query}`, { headers: { accept: 'application/json', 'user-agent': userAgent ?? 'auregistre-npm' } });
	if (!response.ok) throw new Error(`the gazette answered HTTP ${response.status}`);
	const { results } = await response.json();
	if (!Array.isArray(results)) throw new Error('the gazette answered without results');
	const bySiren = new Map();
	for (const { registre: siren, commercant, n, last } of results) {
		if (!NINE_DIGITS.test(String(siren)) || typeof commercant !== 'string' || !sameName(commercant, name)) continue;
		const day = String(last).slice(0, 10);
		const held = bySiren.get(siren);
		const recent = held && held.last >= day ? held : { published_as: commercant.trim(), last: day };
		bySiren.set(siren, { ...recent, siren, n: (held?.n ?? 0) + n });
	}
	return [...bySiren.values()].filter((c) => c.n >= ANNOUNCEMENTS_AT_LEAST).sort((a, b) => b.n - a.n);
}

/**
 * Companies the register did not return and the gazette knows under this name:
 * the renamed ones first, else the most published one that still bears it.
 * Null when a source stayed silent. A person's legal form never comes out.
 */
export async function foundInGazette(name, returned, options) {
	try {
		const published = await publishedAs(name, options);
		const missing = published.filter((c) => !returned.has(c.siren)).slice(0, CANDIDATES);
		const renamed = [];
		const same = [];
		for (const { siren, published_as, last } of missing) {
			const p = await profileOf(siren, options);
			if (!p) continue;
			const held = new Set(nameWords(p.name));
			const company = { siren, name: p.name, city: p.city, postcode: p.postcode, active: p.status === 'unknown' ? null : p.status === 'active', created: p.created, establishments: null, published_as, last_published_as: last };
			(nameWords(name).every((w) => held.has(w)) ? same : renamed).push(company);
		}
		if (renamed.length > 0) return renamed.slice(0, FOUND_AT_MOST);
		return same.filter((c) => c.siren === published[0]?.siren);
	} catch {
		return null;
	}
}
