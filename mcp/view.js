/**
 * What a model receives of an API body: the REST API serves programs, all at
 * once; a model reads its answer again at every turn. The text and the fact
 * are written from the same view, so what is cut in one is cut in the other,
 * and every cut says its count and how to read the rest.
 *
 * No person goes through here: a sole trader keeps dated events without name,
 * address or trademarks, a court-appointed agent is said by the firm, an
 * officer who moves by the office held.
 */
import { BASE_URL } from '../index.js';

const VALUES_SHOWN = 12;
const TRADEMARKS_SHOWN = 20;
const TRADEMARKS_MAX = 200;
export const YEARS_BY_DEFAULT = 5;
export const YEARS_MAX = 20;

const PERSON_FIELDS = new Set(['legal_name', 'registered_office']);
const WITHHELD = 'sole trader, or legal form not verified: name and address are not served here';

const without = (source, keys) => Object.fromEntries(Object.entries(source).filter(([key]) => !keys.includes(key)));
const list = (value) => (Array.isArray(value) ? value : []);

const withoutIdentity = (body) => ({ ...without(body, ['city']), legal_name: null, identity_withheld: WITHHELD });
const withoutPersonFields = (rows) => rows.filter((row) => !PERSON_FIELDS.has(row.field));

const MOVE = /^(Départ|Arrivée)\s*:/;
const NEVER_A_PERSON = /^(Créances|Prix|Établissement|Activité|Chiffre|Résultat)/;

/** A detail line without the name it carries: a move keeps its direction and the office, an appointment the firm. */
export function detailWithoutPerson(detail) {
	if (NEVER_A_PERSON.test(detail)) return detail;
	const move = MOVE.exec(detail);
	if (!move) {
		const bracket = detail.lastIndexOf('(');
		return bracket < 0 ? detail : detail.slice(0, bracket).trim();
	}
	const comma = detail.lastIndexOf(',');
	return comma < 0 ? move[1] : `${move[1]}, ${detail.slice(comma + 1).trim()}`;
}

function cutField(field, whole) {
	const rest = without(field, ['first_known', 'current']);
	const history = list(field.history);
	if (whole || history.length <= VALUES_SHOWN) return rest;
	const end = VALUES_SHOWN / 2;
	return { ...rest, history: [...history.slice(0, end), ...history.slice(-end)], omitted: history.length - VALUES_SHOWN };
}

function cutTrademarks(body, alone) {
	const all = list(body.trademarks);
	const kept = all.slice(0, alone ? TRADEMARKS_MAX : TRADEMARKS_SHOWN);
	return { trademarks: Array.isArray(body.trademarks) ? kept : null, ...(all.length > kept.length ? { trademarks_omitted: all.length - kept.length } : {}) };
}

/** The timeline: cut on every field, whole on the one asked. */
export function timelineView(body, { field, unnamed = false } = {}) {
	const rows = list(body.timeline).filter((f) => field === undefined || f.field === field);
	const asked = (key) => field === undefined || field === key;
	const view = {
		...(unnamed ? withoutIdentity(body) : body),
		timeline: (unnamed ? withoutPersonFields(rows) : rows).map((f) => cutField(f, field !== undefined)),
		...(asked('trademarks') && !unnamed ? cutTrademarks(body, field !== undefined) : { trademarks: null }),
		...(field === undefined ? {} : { field })
	};
	if (!asked('insolvency')) return without(view, ['proceedings', 'insolvency']);
	return { ...view, proceedings: list(body.proceedings).map((p) => (p.appointee ? { ...p, appointee: without(p.appointee, ['person']) } : p)) };
}

function announcementWithoutPerson(change, unnamed) {
	const view = Array.isArray(change.details) ? { ...change, details: change.details.map((d) => detailWithoutPerson(String(d))) } : { ...change };
	if (!unnamed) return view;
	const values = withoutPersonFields(list(change.field_changes));
	return values.length > 0 ? { ...without(view, ['details']), field_changes: values } : without(view, ['details', 'field_changes']);
}

/** The announcements, without a person. `unnamed` holds the SIREN whose name is withheld. */
export const announcementsView = (body, unnamed) => ({
	...body,
	companies: list(body.companies).map((company) => {
		const hide = unnamed.has(company.siren);
		return { ...(hide ? withoutIdentity(company) : company), changes: list(company.changes).map((c) => announcementWithoutPerson(c, hide)) };
	})
});

/** The latest fiscal years, both perimeters, and the names of the years left out. */
export function financialsView(body, years = YEARS_BY_DEFAULT) {
	const all = [...new Set(list(body.statements).map((s) => String(s.fiscal_year)))].sort().reverse();
	const kept = new Set(all.slice(0, years));
	const statements = list(body.statements)
		.filter((s) => kept.has(String(s.fiscal_year)))
		// Two names say a plain ratio where the value is a percentage: only the right names go out.
		.map((s) => ({ ...s, ratios: without(s.ratios ?? {}, ['current_ratio', 'interest_coverage']) }));
	const earlier = all.slice(years);
	return { ...body, statements, ...(earlier.length > 0 ? { earlier_fiscal_years: earlier } : {}) };
}

/* ---------- the citation ---------- */

function subjectOf(body) {
	if (body.scope) return [`défaillances, ${body.scope.name}`, body.scope.page_url ?? BASE_URL];
	const companies = list(body.companies);
	if (Array.isArray(body.companies) && companies.length !== 1) return [`annonces de ${companies.length} entreprises depuis le ${body.since}`, BASE_URL];
	const company = companies[0] ?? body;
	const number = `SIREN ${company.siren}`;
	if (company.identity_withheld) return [number, 'https://www.bodacc.fr'];
	return [company.legal_name ? `${company.legal_name} (${number})` : number, `${BASE_URL}/entreprise/${company.siren}`];
}

/** One citation, ready to paste, in French: who, after which source, what, when, where. */
export const citation = ({ sources, subject, day, page }) => `Auregistre, d'après ${sources}, ${subject}, lu le ${day}, ${page}`;

export function citationOfBody(body) {
	const attributions = list(body.attribution);
	const [subject, page] = subjectOf(body);
	return citation({
		sources: attributions.map((a) => `${a.name} (${a.licence})`).join(' et ') || 'BODACC (Licence Ouverte 2.0)',
		subject,
		day: String(attributions[0]?.retrieved ?? new Date().toISOString()).slice(0, 10),
		page
	});
}
