/**
 * The ten tools, run by this package: each one checks its arguments, reads
 * its source (the documented REST API https://auregistre.fr/api, or the
 * French state register for a name and an identity), writes a text a model
 * can quote, and returns the fingerprinted fact beside it.
 */
import { readFileSync } from 'node:fs';
import { ApiError, BASE_URL, MAX_WATCHED, timeline, financials, officers, grants, stateAid, certifications, changes, insolvencies } from '../index.js';
import { factOfBody, factOfToday, factResult, toolError } from './fact.js';
import { GAZETTE, foundInGazette } from './gazette.js';
import { COMPANIES_PER_NAME, REGISTER, ROWS_READ_PER_NAME, companiesNamed, profileOf, unnamedAmong } from './register.js';
import { YEARS_MAX, announcementsView, citation, citationOfBody, financialsView, timelineView } from './view.js';

const CATALOG = JSON.parse(readFileSync(new URL('./tools.json', import.meta.url), 'utf8'));
const { version: VERSION } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
export const USER_AGENT = `auregistre-npm/${VERSION}`;

const NINE_DIGITS = /^\d{9}$/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DEPARTMENT = /^([0-9]{2}|2[AB]|97[0-9])$/;
const FIELDS = CATALOG.tools.find((t) => t.name === 'get_french_company_timeline').inputSchema.properties.field.enum;
const TRADES = CATALOG.tools.find((t) => t.name === 'get_french_company_insolvency_trend').inputSchema.properties.trade.enum;
const WHERE_A_SIREN = 'A 14-digit SIRET or a VAT number (FR, two characters, the SIREN) works too. Only a name: get_french_company_siren gives the SIREN.';
const SIRET_OR_VAT = /^(?:(\d{9})\d{5}|FR[0-9A-Z]{2}(\d{9}))$/i;

const refuse = (text) => ({ ok: false, text });
const accept = (value) => ({ ok: true, value });

/** A SIREN as written anywhere (spaces, dots, dashes), or the one a SIRET or a VAT number holds, or null. The all-zero filler of the gazette is no company. */
export function sirenOf(raw) {
	if (typeof raw !== 'string' && typeof raw !== 'number') return null;
	const compact = String(raw).replace(/[\s.-]/g, '');
	const held = SIRET_OR_VAT.exec(compact);
	const nine = held ? (held[1] ?? held[2]) : compact;
	return NINE_DIGITS.test(nine) && nine !== '000000000' ? nine : null;
}

const oneSiren = (args) => {
	const siren = sirenOf(args.siren);
	return siren ? accept({ siren }) : refuse(`"${String(args.siren ?? '')}" is not a SIREN: nine digits, e.g. "552081317". ${WHERE_A_SIREN}`);
};

const timelineArgs = (args) => {
	const read = oneSiren(args);
	if (!read.ok || args.field === undefined) return read;
	if (!FIELDS.includes(args.field)) return refuse(`"${String(args.field)}" is not a field. They are: ${FIELDS.join(', ')}. Leave it out for all of them.`);
	return accept({ ...read.value, field: args.field });
};

const financialsArgs = (args) => {
	const read = oneSiren(args);
	if (!read.ok || args.years === undefined) return read;
	if (!Number.isInteger(args.years) || args.years < 1 || args.years > YEARS_MAX) return refuse(`years is a whole number from 1 to ${YEARS_MAX}, not a calendar year.`);
	return accept({ ...read.value, years: args.years });
};

/** A day that exists: 2026-02-31 is refused, not read as another window. */
const isDay = (raw) => typeof raw === 'string' && ISO_DAY.test(raw) && !Number.isNaN(Date.parse(raw)) && new Date(raw).toISOString().slice(0, 10) === raw;

const oneName = (args) => {
	const name = typeof args.name === 'string' ? args.name.trim() : '';
	if (name.length < 2 || name.length > 100) return refuse('Give the name argument a company name, 2 to 100 characters.');
	if (sirenOf(name)) return refuse(`"${name}" is already a company number: pass it to the other tools.`);
	return accept({ name });
};

const watchList = (args) => {
	const list = Array.isArray(args.siren) ? args.siren : typeof args.siren === 'string' ? [args.siren] : [];
	if (list.length === 0) return refuse(`No company was passed. Give the siren argument an array of SIREN. ${WHERE_A_SIREN}`);
	if (list.length > MAX_WATCHED) return refuse(`${list.length} companies were passed and this tool takes at most ${MAX_WATCHED}. Split the list and call again.`);
	const siren = list.map(sirenOf).filter(Boolean);
	const ignored = list.filter((raw) => !sirenOf(raw)).map(String);
	if (siren.length === 0) return refuse(`None of these are SIREN: ${ignored.join(', ')}. ${WHERE_A_SIREN}`);
	if (args.since !== undefined && !isDay(args.since)) {
		return refuse(`"${String(args.since)}" is not a date. Write it as YYYY-MM-DD, or leave it out to look back 30 days.`);
	}
	return accept({ siren, since: args.since, ignored });
};

const trendScope = (args) => {
	const { department, trade } = args;
	if (department !== undefined && trade !== undefined) return refuse('The gazette is not counted by trade within a department: pass at most one of department and trade, or call twice and give both figures.');
	if (department !== undefined) {
		const code = String(department).trim().toUpperCase();
		return DEPARTMENT.test(code) ? accept({ department: code }) : refuse(`"${department}" is not a French department code. Use two digits, 2A or 2B for Corsica, three digits overseas.`);
	}
	if (trade !== undefined) {
		const slug = String(trade).trim().toLowerCase();
		return TRADES.includes(slug) ? accept({ trade: slug }) : refuse(`"${trade}" is not one of the trades this covers. They are: ${TRADES.join(', ')}.`);
	}
	return accept({});
};

/* ---------- the texts ---------- */

const money = (amount) => (amount && typeof amount.value === 'number' ? `${amount.value.toLocaleString('en-US')} ${amount.currency ?? ''}`.trim() : 'not stated');
const count = (n) => (typeof n === 'number' ? n.toLocaleString('en-US') : 'not stated');
const line = (label, value) => (value ? [`${label}: ${value}`] : []);
const footer = (url, page) => ['', ...line('Page', page), `Read from: ${url}`];

function timelineText(body, url) {
	const fields = (body.timeline ?? []).flatMap((f) => {
		const rows = (f.history ?? []).map((h, i, all) => `- ${h.date}  ${h.value}${i === all.length - 1 ? '  (current)' : ''}`);
		if (f.omitted) rows.splice(rows.length / 2, 0, `- ... ${f.omitted} intermediate values omitted: call again with field "${f.field}" for all of them`);
		return [`## ${f.label} (${f.changes} change${f.changes === 1 ? '' : 's'})`, ...rows, ''];
	});
	const listOnly = body.field === 'insolvency' || body.field === 'trademarks';
	const none = listOnly || body.identity_withheld ? [] : [body.field ? `No change of ${body.field} in the gazette since 2008.` : 'No field has changed in the gazette since 2008.', ''];
	const marks = (body.trademarks ?? []).map((m) => `- ${m.filed_on ?? 'undated'}  ${m.name ?? '(figurative mark)'} (no. ${m.number}) ${m.in_force ? 'in force' : 'no longer in force'}`);
	if (body.trademarks_omitted) marks.push(`- ... ${body.trademarks_omitted} older filings omitted${body.field ? '' : ': call again with field "trademarks"'}`);
	const proceedings = (body.proceedings ?? []).map((p) => `- ${p.date} ${p.title}${p.status ? ` [${p.status}]` : ''}${p.source ? `  ${p.source}` : ''}`);
	const insolvency = body.insolvency ? `Insolvency now: ${body.insolvency.status} since ${body.insolvency.since}.` : 'No insolvency proceeding in force.';
	return [
		`# ${body.identity_withheld ? `(${body.identity_withheld})` : (body.legal_name ?? body.siren)} (SIREN ${body.siren}), what changed and when`,
		'',
		...(fields.length > 0 ? fields : none),
		...('proceedings' in body ? [insolvency] : []),
		...(proceedings.length > 0 ? ['', 'Insolvency judgments, by judgment date:', ...proceedings] : []),
		...(marks.length > 0 ? ['', 'Trademark filings, most recent first:', ...marks] : []),
		...(body.identity_withheld ? [] : footer(url))
	].join('\n');
}

const RATIOS = [
	['ebitda_margin_percent', 'EBITDA margin', '%'],
	['debt_ratio_percent', 'debt ratio', '%'],
	['liquidity_ratio_percent', 'liquidity (current assets/current liabilities)', '%'],
	['interest_to_ebitda_percent', 'interest/EBITDA', '%'],
	['customer_credit_days', 'customer credit', 'days'],
	['supplier_credit_days', 'supplier credit', 'days']
];
const SUSPECT_UNIT = 'SUSPECT UNIT: about 1,000 times below the years before and after, most likely filed in thousands of euros. Do not quote these amounts as they are.';

function financialsText(body, url) {
	const years = (body.statements ?? []).map((s) => {
		const ratios = RATIOS.filter(([key]) => typeof s.ratios?.[key] === 'number').map(([key, name, unit]) => `${name} ${unit === '%' ? s.ratios[key].toFixed(1) : Math.round(s.ratios[key])} ${unit}`);
		return [
			`- ${s.fiscal_year} (${s.perimeter}, closed ${s.fiscal_year_end}): revenue ${money(s.revenue)}${typeof s.revenue_change_percent === 'number' ? ` (${s.revenue_change_percent}%)` : ''}, EBITDA ${money(s.ebitda)}, net income ${money(s.net_income)}`,
			...(ratios.length > 0 ? [ratios.join(', ')] : []),
			...(s.amounts_suspected_in_thousands ? [SUSPECT_UNIT] : [])
		].join(' | ');
	});
	const earlier = body.earlier_fiscal_years ?? [];
	const shown = new Set((body.statements ?? []).map((s) => s.fiscal_year)).size;
	return [
		`# Annual accounts of SIREN ${body.siren}, most recent first`,
		'',
		...years,
		...(earlier.length > 0 ? ['', `Earlier fiscal years not shown (${earlier.join(', ')}): call again with years ${shown + earlier.length}.`] : []),
		'',
		'legal_entity and group figures never add up: quote the perimeter with the figure.',
		...footer(url)
	].join('\n');
}

function grantsText(body, url) {
	const rows = (body.grants ?? []).map((g) => `- ${g.date}: ${money(g.amount)}, ${g.purpose} (${g.scheme}, decision ${g.decision_reference})`);
	const c = body.coverage ?? {};
	return [`# ADEME grants to SIREN ${body.siren}: ${count(c.grants_served)} of ${count(c.grants_total)} shown`, '', ...rows, ...line('All of them', c.all_grants_url), ...footer(url, body.page)].join('\n');
}

function stateAidText(body, url) {
	const rows = (body.state_aid ?? []).map((a) => `- ${a.granted_on}: ${a.amount ? money(a.amount) : (a.amount_range ?? 'amount not stated')}, ${a.objective}, by ${a.granting_authority} (${a.instrument}; ${a.scheme?.number ?? ''} ${a.reference ?? ''})`.trim());
	const c = body.coverage ?? {};
	return [`# State aid to SIREN ${body.siren}: ${count(c.aid_served)} of ${count(c.aid_total)} shown`, '', ...rows, ...footer(url, body.page)].join('\n');
}

function certificationsText(body, url) {
	const rows = (body.events ?? []).map((e) => `- ${e.date} ${e.register}: ${e.event}${e.proof ? ` (proof ${e.proof.sha256}, ${e.proof.verify_url})` : ''}`);
	return [`# Certification register events of SIREN ${body.siren}, most recent first`, '', ...rows, ...footer(url, body.page)].join('\n');
}

function officersText(body, url) {
	const rows = (body.officers ?? []).map((o) => {
		const h = o.insolvency_history ?? { count: 0, companies: [] };
		const others = (h.companies ?? []).map((c) => `${c.name} (${c.siren}) ${c.procedure} on ${c.date}`).join('; ');
		return `- ${o.name}, ${o.role}: ${h.count === 0 ? 'no insolvency in the other companies they run' : `${h.count} other compan${h.count === 1 ? 'y' : 'ies'} in insolvency: ${others}`}`;
	});
	return [`# Officers of SIREN ${body.siren} and the insolvencies of their other companies`, '', ...(rows.length > 0 ? rows : ['No officer on record.']), '', 'A procedure may predate the arrival of the officer in that company, and says nothing of their part in it. Five officers at most are listed.', ...footer(url)].join('\n');
}

function announcementsText(body, url, ignored) {
	const companies = body.companies ?? [];
	const blocks = companies.flatMap((c) => [
		'',
		`## ${c.identity_withheld ? `(${c.identity_withheld})` : (c.legal_name ?? c.siren)} (SIREN ${c.siren}${c.city ? `, ${c.city}` : ''})`,
		...line('Status', c.status_label),
		...((c.changes ?? []).length === 0 ? ['Nothing published.'] : c.changes.map((x) => `- ${x.published_on ?? x.date} ${x.title}${(x.field_changes ?? []).map((v) => `, ${v.field} from "${v.before}" to "${v.after}"`).join('')}${(x.details ?? []).length > 0 ? `: ${x.details.join('; ')}` : ''} (${x.source})`))
	]);
	const moved = companies.filter((c) => (c.changes ?? []).length > 0).length;
	return [
		`# Published since ${body.since}: ${moved} of ${companies.length} compan${companies.length === 1 ? 'y' : 'ies'} moved`,
		...blocks,
		...(ignored.length > 0 ? ['', `Not looked at, these are not SIREN: ${ignored.join(', ')}.`] : []),
		...(companies.some((c) => c.identity_withheld) ? [] : footer(url))
	].join('\n');
}

/** The structured trend the output schema declares: the API answer minus its envelope. */
export function trendFact(body) {
	const scope = body.scope ?? {};
	const fact = {
		scope: { kind: scope.kind, code: scope.code ?? null, name: scope.name },
		window: body.window,
		reference: body.reference,
		change_percent: body.change_percent ?? null,
		monthly: body.monthly,
		by_nature: body.by_nature,
		page_url: scope.page_url
	};
	if (Array.isArray(body.by_department)) fact.by_department = body.by_department;
	return fact;
}

function trendText(body, url) {
	const w = body.window ?? {};
	const r = body.reference ?? {};
	const change = typeof body.change_percent === 'number' ? `${body.change_percent > 0 ? '+' : ''}${body.change_percent}%` : 'not computable (reference is zero)';
	return [
		`# Insolvency openings, ${body.scope?.name ?? 'France'}`,
		'',
		`${w.from} to ${w.to}: ${count(w.openings)} openings, against ${count(r.openings)} from ${r.from} to ${r.to} (${change}).`,
		...(body.by_nature ?? []).map((n) => `- ${n.nature}: ${count(n.openings)}`),
		...(Array.isArray(body.by_department) ? ['', 'Departments over the window, largest first:', body.by_department.map((d) => `${d.code} ${d.name} ${count(d.openings)}`).join(' | '), ''] : []),
		'Closures are not counted; the running month is left out.',
		...footer(url, body.scope?.page_url)
	].join('\n');
}

function companiesText(name, { companies, more, gazette }) {
	const row = (c) => {
		const place = [c.postcode, c.city].filter(Boolean).join(' ');
		const state = [c.active === null ? 'state unknown' : c.active ? 'active' : 'ceased', c.created ? `created ${c.created}` : '', c.establishments === null ? '' : `${c.establishments} establishment${c.establishments === 1 ? '' : 's'} ever`].filter(Boolean).join(', ');
		return [`- ${c.siren} ${c.name}`, place].filter(Boolean).join(', ') + ` (${state})`;
	};
	const known = (gazette ?? []).map((c) => `${row(c)}, published as "${c.published_as}", last on ${c.last_published_as}`);
	return [
		`# Companies named "${name}"`,
		'',
		...(companies.length > 0 ? companies.map(row) : ['None in the first register results.']),
		'',
		...(known.length > 0 ? ['## Published under this name in the official gazette', ...known, ''] : []),
		...(gazette === null ? ['Former names could not be read this time: a renamed company may be missing.'] : []),
		...(more > 0 ? [`${more} more of the first ${ROWS_READ_PER_NAME} register results carry this name: add a word to narrow it.`] : []),
		'Pass the SIREN to the other tools. Several lines: check the town and the size before choosing.'
	].join('\n');
}

/** What the gazette says of a proceeding. The register keeps a liquidated company "active" until it is struck off. */
function insolvencyLine({ status, insolvency }) {
	if (insolvency === 'unread') return 'Insolvency: the gazette was not read in full, nothing can be said here. Call get_french_company_timeline, field "insolvency".';
	if (insolvency === 'none') return 'Insolvency (gazette, since 2008): none in force on record';
	return `Insolvency (gazette): ${insolvency.status}, since ${insolvency.since}.${status === 'active' ? ' The register keeps it active until it is struck off.' : ''}`;
}

async function insolvencyOf(siren, options) {
	try {
		const body = await timeline(siren, options);
		if (body.insolvency) return body.insolvency;
		return body.coverage?.complete === true ? 'none' : 'unread';
	} catch (error) {
		// 404: the gazette never described this company, so no proceeding either.
		return error instanceof ApiError && error.status === 404 ? 'none' : 'unread';
	}
}

function profileText(p) {
	const seat = [p.postcode, p.city].filter(Boolean).join(' ');
	const status = p.status === 'ceased' ? `ceased${p.ceased_on ? ` on ${p.ceased_on}` : ''}` : p.status === 'active' ? 'active' : 'not stated by the register';
	return [
		`# ${p.name} (SIREN ${p.siren}), today`,
		'',
		`Legal form: ${p.legal_form} (${p.legal_form_code})`,
		...line('Head office', seat),
		`Status: ${status}`,
		insolvencyLine(p),
		...line('Created', p.created),
		...line('Main activity (NAF)', p.activity_code),
		'',
		'What changed and when: get_french_company_timeline.',
		`Page: ${p.page_url}`
	].join('\n');
}

/* ---------- the readings ---------- */

/** An API refusal said in the API's own words, with the wait when it gives one. */
const refusalText = (error) =>
	`${error.title ?? 'Refused'}. ${error.detail ?? ''}${error.retryAfterSeconds ? ` Retry in ${error.retryAfterSeconds} seconds.` : ''}`.trim();

/** Read one REST address, already cut to its view; an API refusal or a network failure is a tool error, never a crash. */
async function fromApi(read, render, factOf = (body) => factOfBody(body)) {
	try {
		const { body, url } = await read();
		return factResult(factOf(body), render(body, url), citationOfBody(body));
	} catch (error) {
		if (error instanceof ApiError) return toolError(refusalText(error));
		return toolError(`auregistre.fr did not answer: ${error.message}. This says nothing about the company: retry shortly.`);
	}
}

const COMPANIES_ONLY = 'Officers are served for companies only. This SIREN is a sole trader, or its legal form could not be verified: do not retry.';
const REGISTER_SILENT = 'The French state register did not answer. This says nothing about the company: retry shortly.';

const bySiren = (client, path, render, { check = oneSiren, view = (body) => body } = {}) => ({
	check,
	run: ({ siren, ...asked }, options) =>
		fromApi(async () => ({ body: await view(await client(siren, options), asked, options), url: `${BASE_URL}/api/company/${siren}${path}` }), render)
});

const BOTH = { nom: `${REGISTER.nom} and ${GAZETTE.nom}`, url: REGISTER.url };
const REGISTER_CITED = "Recherche d'entreprises, API de l'État (Licence Ouverte 2.0)";
const GAZETTE_CITED = `${GAZETTE.nom} (Licence Ouverte 2.0)`;
const citeRegister = (subject, page, withGazette = false) => citation({ sources: withGazette ? `${REGISTER_CITED} et ${GAZETTE_CITED}` : REGISTER_CITED, subject, day: new Date().toISOString().slice(0, 10), page });

/** The announcements without a person; the legal form is only asked for a company that has something to show. */
async function announced(siren, options) {
	const body = await changes(siren, options);
	const moved = (body.companies ?? []).filter((c) => (c.changes ?? []).length > 0 || c.legal_name).map((c) => c.siren);
	return announcementsView(body, await unnamedAmong(moved, options));
}

const trendPath = ({ department, trade }) =>
	department ? `/api/insolvencies/department/${department}` : trade ? `/api/insolvencies/trade/${trade}` : '/api/insolvencies';

/** Every tool: how its arguments are checked, and how it runs once they are. */
export const TOOLS = {
	get_french_company_siren: {
		check: oneName,
		async run({ name }, options) {
			let found;
			try {
				found = await companiesNamed(name, options);
			} catch {
				return toolError(REGISTER_SILENT);
			}
			const gazette = await foundInGazette(name, new Set(found.companies.map((c) => c.siren)), options);
			if (found.companies.length === 0 && !gazette?.length) return toolError(`No French company is registered under a name holding every word of "${name}". Check the spelling, or drop a word.`);
			// Five companies in all: what the gazette adds takes the last places.
			const companies = found.companies.slice(0, COMPANIES_PER_NAME - (gazette?.length ?? 0));
			const more = found.more + found.companies.length - companies.length;
			const fact = { query: name, companies, more_matches: more, found_in_gazette: gazette };
			return factResult(factOfToday(fact, gazette?.length ? BOTH : REGISTER), companiesText(name, { companies, more, gazette }), citeRegister(`recherche du nom "${name}"`, BASE_URL, Boolean(gazette?.length)));
		}
	},
	get_french_company_profile: {
		check: oneSiren,
		async run({ siren }, options) {
			let profile;
			try {
				profile = await profileOf(siren, options);
			} catch {
				return toolError(REGISTER_SILENT);
			}
			if (!profile) return toolError(`No company with SIREN ${siren} is served here (sole trader, identity not public, or unknown). Do not retry.`);
			const known = { ...profile, insolvency: await insolvencyOf(siren, options) };
			return factResult(factOfToday(known, BOTH), profileText(known), citeRegister(`${profile.name} (SIREN ${siren})`, profile.page_url, true));
		}
	},
	get_french_company_timeline: bySiren(timeline, '/timeline', timelineText, {
		check: timelineArgs,
		view: async (body, { field }, options) => timelineView(body, { field, unnamed: (await unnamedAmong([body.siren], options)).has(body.siren) })
	}),
	get_french_company_financials: bySiren(financials, '/financials', financialsText, { check: financialsArgs, view: (body, { years }) => financialsView(body, years) }),
	get_french_company_ademe_grants: bySiren(grants, '/grants', grantsText),
	get_french_company_state_aid: bySiren(stateAid, '/state-aid', stateAidText),
	get_french_company_certifications: bySiren(certifications, '/certifications', certificationsText),
	get_french_company_officers_insolvencies: {
		check: oneSiren,
		async run({ siren }, options) {
			// The officer of a sole trader is the person: only a company answers here.
			if ((await unnamedAmong([siren], options)).has(siren)) return toolError(COMPANIES_ONLY);
			return bySiren(officers, '', officersText).run({ siren }, options);
		}
	},
	get_french_company_announcements: {
		check: watchList,
		run: ({ siren, since, ignored }, options) =>
			fromApi(
				async () => ({ body: await announced(siren, { ...options, since }), url: `${BASE_URL}/api/changes?siren=${siren.join(',')}${since ? `&since=${since}` : ''}` }),
				(body, url) => announcementsText(body, url, ignored)
			)
	},
	get_french_company_insolvency_trend: {
		check: trendScope,
		async run(scope, options) {
			return fromApi(
				async () => ({ body: await insolvencies(scope.department || scope.trade ? scope : undefined, options), url: `${BASE_URL}${trendPath(scope)}` }),
				trendText,
				(body) => factOfBody(body, trendFact(body))
			);
		}
	}
};

/** Check the arguments, then run the tool; a refusal is a tool error the model can act on. */
export async function runTool(params = {}, options = {}) {
	const tool = TOOLS[params.name];
	if (!tool) return toolError(`Unknown tool: ${params.name}`);
	const checked = tool.check(params.arguments ?? {});
	if (!checked.ok) return toolError(checked.text);
	return tool.run(checked.value, { userAgent: USER_AGENT, ...options });
}
