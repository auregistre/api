/**
 * The two tools that read the French state register directly
 * (recherche-entreprises.api.gouv.fr, public, no key): a name to its SIREN,
 * and a SIREN to its identity today.
 *
 * Neither ever serves a natural person. The register query excludes sole
 * traders, and every row is dropped again here when its legal form is a
 * person's (codes 1xxx and 2xxx) or when the register does not publish it.
 */
import { BASE_URL } from '../index.js';

export const REGISTER = { nom: 'Recherche d entreprises (French state register)', url: 'https://recherche-entreprises.api.gouv.fr' };
const SEARCH = `${REGISTER.url}/search`;

export const COMPANIES_PER_NAME = 5;
export const ROWS_READ_PER_NAME = 25;
const PERSON_FORM = /^[12]/;
const NINE_DIGITS = /^\d{9}$/;
/** Legal forms dropped from the words searched: "Danone SA" is Danone. */
const FORMS = new Set(['sa', 'sas', 'sasu', 'sarl', 'eurl', 'sci', 'snc', 'scop', 'sca', 'selarl']);

/** The forms met most often, by INSEE code; any other is said by its code. */
const FORM_NAMES = {
	5499: 'SARL',
	5498: 'EURL (single-member SARL)',
	5710: 'SAS',
	5720: 'SASU (single-member SAS)',
	5599: 'SA with a board of directors',
	5505: 'SA with a supervisory board',
	6540: 'SCI (property company)',
	5202: 'SNC (general partnership)',
	5785: 'SELAS',
	5385: 'SELARL',
	9220: 'Declared association',
	7210: 'Commune',
	5308: 'SCA'
};

/** Lower case, accents off, split on anything that is not a letter or a digit. */
export const words = (text) =>
	String(text)
		.normalize('NFD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter(Boolean);

const searchedWords = (name) => {
	const all = words(name);
	const useful = all.filter((w) => !FORMS.has(w));
	return useful.length > 0 ? useful : all;
};

const FORM_LEFTOVERS = new Set(['s', 'a', 'se']);

/** The words of a name without its legal form: "TOTAL S.A." is "Total". */
export const nameWords = (name) => {
	const all = searchedWords(name);
	const useful = all.filter((w) => !FORM_LEFTOVERS.has(w));
	return useful.length > 0 ? useful : all;
};

const text = (v) => (typeof v === 'string' && v.length > 0 ? v : null);

/** A row the register publishes and that is not a person. */
const showable = (row) =>
	NINE_DIGITS.test(String(row.siren)) &&
	typeof row.nature_juridique === 'string' &&
	!PERSON_FORM.test(row.nature_juridique) &&
	row.statut_diffusion === 'O' &&
	text(row.nom_complet) !== null;

async function search(params, { fetch: doFetch = globalThis.fetch, userAgent } = {}) {
	const url = `${SEARCH}?${new URLSearchParams({ ...params, est_entrepreneur_individuel: 'false', page: '1' })}`;
	const response = await doFetch(url, { headers: { accept: 'application/json', 'user-agent': userAgent ?? 'auregistre-npm' } });
	if (!response.ok) throw new Error(`the French state register answered HTTP ${response.status}`);
	const body = await response.json();
	return Array.isArray(body.results) ? body.results : [];
}

const companyOfRow = (row) => {
	const seat = row.siege ?? {};
	return {
		siren: row.siren,
		name: row.nom_complet,
		city: text(seat.libelle_commune),
		postcode: text(seat.code_postal),
		active: row.etat_administratif === 'A' ? true : row.etat_administratif === 'C' ? false : null,
		created: text(row.date_creation),
		establishments: Number.isInteger(row.nombre_etablissements) ? row.nombre_etablissements : null
	};
};

/** The first five, but the last place goes to the largest company left out: five small namesakes must not hide the group. */
function chosen(found) {
	const size = (company) => company.establishments ?? 0;
	const head = found.slice(0, COMPANIES_PER_NAME);
	const [largest] = found.slice(COMPANIES_PER_NAME).sort((a, b) => size(b) - size(a));
	if (!largest || size(largest) <= Math.max(...head.map(size))) return head;
	return [...head.slice(0, -1), largest];
}

/** Up to five companies whose name or acronym holds every word asked, and how many more do. */
export async function companiesNamed(name, options) {
	const wanted = searchedWords(name);
	const rows = await search({ q: wanted.join(' '), minimal: 'true', include: 'siege', per_page: String(ROWS_READ_PER_NAME) }, options);
	const found = rows
		.filter(showable)
		.filter((row) => {
			const held = new Set(words(`${row.nom_complet} ${row.sigle ?? ''}`));
			return wanted.every((w) => held.has(w));
		})
		.map(companyOfRow);
	const companies = chosen(found);
	return { companies, more: found.length - companies.length };
}

const pageSlug = (name, siren) => `${words(name).join('-')}-${siren}`;

/**
 * Among these SIREN, the ones whose name is withheld: a person's legal form, a
 * unit the register does not publish, and any it did not answer for. One
 * reading after the other: the register limits calls per address.
 */
export async function unnamedAmong(sirens, options) {
	const unnamed = new Set();
	for (const siren of sirens) {
		const profile = await profileOf(siren, options).catch(() => null);
		if (!profile) unnamed.add(siren);
	}
	return unnamed;
}

/** The identity of one company today, or null when it is a person, unpublished or unknown. */
export async function profileOf(siren, options) {
	const rows = await search({ q: siren, per_page: '1' }, options);
	const row = rows.find((r) => r.siren === siren);
	if (!row || !showable(row)) return null;
	const name = text(row.nom_raison_sociale) ?? row.nom_complet;
	const seat = row.siege ?? {};
	return {
		siren,
		name,
		legal_form: FORM_NAMES[row.nature_juridique] ?? `INSEE legal form ${row.nature_juridique}`,
		legal_form_code: row.nature_juridique,
		city: text(seat.libelle_commune),
		postcode: text(seat.code_postal),
		status: row.etat_administratif === 'A' ? 'active' : row.etat_administratif === 'C' ? 'ceased' : 'unknown',
		ceased_on: row.etat_administratif === 'C' ? text(row.date_fermeture) : null,
		created: text(row.date_creation),
		activity_code: text(row.activite_principale),
		page_url: `${BASE_URL}/entreprise/${pageSlug(name, siren)}`
	};
}
