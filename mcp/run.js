/**
 * The ten tools, run by this package: each one checks its arguments, reads
 * its source (the documented REST API https://auregistre.fr/api, or the
 * French state register for a name and an identity), writes a text a model
 * can quote, and returns the fingerprinted fact beside it.
 */
import { readFileSync } from 'node:fs';
import { ApiError, BASE_URL, MAX_WATCHED, timeline, financials, officers, grants, stateAid, certifications, changes, insolvencies } from '../index.js';
import { factOfBody, factOfToday, factResult, toolError } from './fact.js';
import { REGISTER, companiesNamed, profileOf } from './register.js';

const CATALOG = JSON.parse(readFileSync(new URL('./tools.json', import.meta.url), 'utf8'));
const { version: VERSION } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
export const USER_AGENT = `auregistre-npm/${VERSION}`;

const NINE_DIGITS = /^\d{9}$/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DEPARTMENT = /^([0-9]{2}|2[AB]|97[0-9])$/;
const TRADES = CATALOG.tools.find((t) => t.name === 'get_french_company_insolvency_trend').inputSchema.properties.trade.enum;
const WHERE_A_SIREN = 'Only a name: get_french_company_siren gives the SIREN.';

const refuse = (text) => ({ ok: false, text });
const accept = (value) => ({ ok: true, value });

/** A SIREN as written anywhere (spaces, dots, dashes), or null. The all-zero filler of the gazette is no company. */
export function sirenOf(raw) {
	if (typeof raw !== 'string' && typeof raw !== 'number') return null;
	const nine = String(raw).replace(/[\s.-]/g, '');
	return NINE_DIGITS.test(nine) && nine !== '000000000' ? nine : null;
}

const oneSiren = (args) => {
	const siren = sirenOf(args.siren);
	return siren ? accept({ siren }) : refuse(`"${String(args.siren ?? '')}" is not a SIREN: nine digits, e.g. "552081317". ${WHERE_A_SIREN}`);
};

const oneName = (args) => {
	const name = typeof args.name === 'string' ? args.name.trim() : '';
	if (name.length < 2 || name.length > 100) return refuse('Give the name argument a company name, 2 to 100 characters.');
	if (sirenOf(name)) return refuse(`"${name}" is already a SIREN: pass it to the other tools.`);
	return accept({ name });
};

const watchList = (args) => {
	const list = Array.isArray(args.siren) ? args.siren : typeof args.siren === 'string' ? [args.siren] : [];
	if (list.length === 0) return refuse(`No company was passed. Give the siren argument an array of SIREN. ${WHERE_A_SIREN}`);
	if (list.length > MAX_WATCHED) return refuse(`${list.length} companies were passed and this tool takes at most ${MAX_WATCHED}. Split the list and call again.`);
	const siren = list.map(sirenOf).filter(Boolean);
	const ignored = list.filter((raw) => !sirenOf(raw)).map(String);
	if (siren.length === 0) return refuse(`None of these are SIREN: ${ignored.join(', ')}. ${WHERE_A_SIREN}`);
	if (args.since !== undefined && !(typeof args.since === 'string' && ISO_DAY.test(args.since))) {
		return refuse(`"${String(args.since)}" is not a date. Write it as YYYY-MM-DD, or leave it out to look back 30 days.`);
	}
	return accept({ siren, since: args.since, ignored });
};

const trendScope = (args) => {
	const { department, trade } = args;
	if (department !== undefined && trade !== undefined) return refuse('Pass at most one of department and trade, or neither for the whole country.');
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
	const fields = (body.timeline ?? []).map((f) => `- ${f.label}: ${f.current?.value ?? '?'} since ${f.current?.date ?? '?'} (${f.changes} change${f.changes === 1 ? '' : 's'}; first known ${f.first_known?.value ?? '?'} on ${f.first_known?.date ?? '?'})`);
	const proceedings = (body.proceedings ?? []).map((p) => `- ${p.date} ${p.title}${p.status ? ` [${p.status}]` : ''}`);
	return [
		`# ${body.legal_name ?? body.siren} (SIREN ${body.siren}), what changed and when`,
		'',
		...(fields.length > 0 ? fields : ['No field has changed in the gazette since 2008.']),
		'',
		body.insolvency ? `Insolvency now: ${body.insolvency.status} since ${body.insolvency.since}.` : 'No insolvency proceeding in force.',
		...(proceedings.length > 0 ? ['', 'Insolvency judgments, by judgment date:', ...proceedings] : []),
		...footer(url)
	].join('\n');
}

function financialsText(body, url) {
	const years = (body.statements ?? []).slice(0, 6).map((s) =>
		`- ${s.fiscal_year} (${s.perimeter}, closed ${s.fiscal_year_end}): revenue ${money(s.revenue)}${typeof s.revenue_change_percent === 'number' ? ` (${s.revenue_change_percent}%)` : ''}, EBITDA ${money(s.ebitda)}, net income ${money(s.net_income)}`
	);
	return [`# Annual accounts of SIREN ${body.siren}, most recent first`, '', ...years, '', 'legal_entity and group figures never add up: quote the perimeter with the figure.', ...footer(url)].join('\n');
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
	return [`# Officers of SIREN ${body.siren} and the insolvencies of their other companies`, '', ...(rows.length > 0 ? rows : ['No officer on record.']), ...footer(url)].join('\n');
}

function announcementsText(body, url, ignored) {
	const companies = body.companies ?? [];
	const blocks = companies.flatMap((c) => [
		'',
		`## ${c.legal_name ?? c.siren} (SIREN ${c.siren}${c.city ? `, ${c.city}` : ''})`,
		...((c.changes ?? []).length === 0 ? ['Nothing published.'] : c.changes.map((x) => `- ${x.published_on ?? x.date} ${x.title}${(x.details ?? []).length > 0 ? `: ${x.details.join('; ')}` : ''} (${x.source})`))
	]);
	const moved = companies.filter((c) => (c.changes ?? []).length > 0).length;
	return [
		`# Published since ${body.since}: ${moved} of ${companies.length} compan${companies.length === 1 ? 'y' : 'ies'} moved`,
		...blocks,
		...(ignored.length > 0 ? ['', `Not looked at, these are not SIREN: ${ignored.join(', ')}.`] : []),
		...footer(url)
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
		'Closures are not counted; the running month is left out.',
		...footer(url, body.scope?.page_url)
	].join('\n');
}

function companiesText(name, companies) {
	const rows = companies.map((c) => {
		const place = [c.postcode, c.city].filter(Boolean).join(' ');
		const state = [c.active ? 'active' : 'ceased', c.created ? `created ${c.created}` : ''].filter(Boolean).join(', ');
		return [`- ${c.siren} ${c.name}`, place].filter(Boolean).join(', ') + ` (${state})`;
	});
	return [`# Companies named "${name}"`, '', ...rows, '', 'Pass the SIREN to the other tools. Several lines: check the town before choosing.'].join('\n');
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

/** Read one REST address; an API refusal or a network failure is a tool error, never a crash. */
async function fromApi(read, render, factOf = (body) => factOfBody(body)) {
	try {
		const { body, url } = await read();
		return factResult(factOf(body), render(body, url));
	} catch (error) {
		if (error instanceof ApiError) return toolError(refusalText(error));
		return toolError(`auregistre.fr did not answer: ${error.message}. This says nothing about the company: retry shortly.`);
	}
}

const REGISTER_SILENT = 'The French state register did not answer. This says nothing about the company: retry shortly.';

const bySiren = (client, path, render) => ({
	check: oneSiren,
	run: ({ siren }, options) => fromApi(async () => ({ body: await client(siren, options), url: `${BASE_URL}/api/company/${siren}${path}` }), render)
});

const trendPath = ({ department, trade }) =>
	department ? `/api/insolvencies/department/${department}` : trade ? `/api/insolvencies/trade/${trade}` : '/api/insolvencies';

/** Every tool: how its arguments are checked, and how it runs once they are. */
export const TOOLS = {
	get_french_company_siren: {
		check: oneName,
		async run({ name }, options) {
			let companies;
			try {
				companies = await companiesNamed(name, options);
			} catch {
				return toolError(REGISTER_SILENT);
			}
			if (companies.length === 0) return toolError(`No French company is registered under a name holding every word of "${name}". Check the spelling, or drop a word.`);
			return factResult(factOfToday({ query: name, companies }, REGISTER), companiesText(name, companies));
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
			return factResult(factOfToday(profile, REGISTER), profileText(profile));
		}
	},
	get_french_company_timeline: bySiren(timeline, '/timeline', timelineText),
	get_french_company_financials: bySiren(financials, '/financials', financialsText),
	get_french_company_ademe_grants: bySiren(grants, '/grants', grantsText),
	get_french_company_state_aid: bySiren(stateAid, '/state-aid', stateAidText),
	get_french_company_certifications: bySiren(certifications, '/certifications', certificationsText),
	get_french_company_officers_insolvencies: bySiren(officers, '', officersText),
	get_french_company_announcements: {
		check: watchList,
		run: ({ siren, since, ignored }, options) =>
			fromApi(
				async () => ({ body: await changes(siren, { ...options, since }), url: `${BASE_URL}/api/changes?siren=${siren.join(',')}${since ? `&since=${since}` : ''}` }),
				(body, url) => announcementsText(body, url, ignored)
			)
	},
	get_french_company_insolvency_trend: {
		check: trendScope,
		async run(scope, options) {
			const result = await fromApi(
				async () => ({ body: await insolvencies(scope.department || scope.trade ? scope : undefined, options), url: `${BASE_URL}${trendPath(scope)}` }),
				trendText,
				(body) => factOfBody(body, trendFact(body))
			);
			if (result.isError) return result;
			return { ...result, content: [...result.content, { type: 'text', text: JSON.stringify(result.structuredContent) }] };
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
