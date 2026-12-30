import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runTool, sirenOf } from '../mcp/run.js';
import { fingerprint } from '../mcp/fact.js';

const ENVELOPE = {
	attribution: [{ name: 'BODACC', url: 'https://www.bodacc.fr', licence: 'Licence Ouverte 2.0 (Etalab)', retrieved: '2026-12-17T05:00:00Z' }],
	served_by: { name: 'Auregistre', url: 'https://auregistre.fr/api' },
	terms: 'https://auregistre.fr/cgu',
	documentation: 'https://auregistre.fr/api',
	notice: 'n'
};

/** A fetch that records each address and answers the body given for the first matching path, else 404. */
function fakeFetch(routes) {
	const urls = [];
	const doFetch = async (url) => {
		urls.push(String(url));
		const hit = Object.entries(routes).find(([path]) => String(url).includes(path));
		if (!hit) return new Response(JSON.stringify({ title: 'Not found', detail: 'No such company.', status: 404 }), { status: 404 });
		const [status, body] = Array.isArray(hit[1]) ? hit[1] : [200, hit[1]];
		return new Response(JSON.stringify(body), { status });
	};
	return { doFetch, urls };
}

const call = (name, args, routes) => {
	const fake = fakeFetch(routes);
	return runTool({ name, arguments: args }, { fetch: fake.doFetch }).then((answer) => ({ answer, urls: fake.urls }));
};

function assertFact(answer) {
	assert.notEqual(answer.isError, true, answer.content?.[0]?.text);
	const { fait, source, date, empreinte } = answer.structuredContent;
	assert.equal(empreinte, fingerprint({ fait, source, date }));
	assert.ok(answer.content[0].text.includes(`Cite as: ${answer.structuredContent.cite}\n`));
	assert.match(answer.content[0].text, /Source: .+ read on \d{4}-\d{2}-\d{2}\. Fingerprint sha256:[0-9a-f]{64}/);
}

const ROW = (over = {}) => ({
	siren: '794598813',
	nom_complet: 'DOCTOLIB',
	nom_raison_sociale: 'DOCTOLIB',
	nature_juridique: '5710',
	statut_diffusion: 'O',
	etat_administratif: 'A',
	date_creation: '2013-07-15',
	activite_principale: '62.01Z',
	siege: { libelle_commune: 'LEVALLOIS-PERRET', code_postal: '92300' },
	...over
});

test('sirenOf takes the written forms and refuses the rest', () => {
	assert.equal(sirenOf('794 598 813'), '794598813');
	assert.equal(sirenOf('794.598.813'), '794598813');
	assert.equal(sirenOf('794 598 813 00015'), '794598813');
	assert.equal(sirenOf('FR31794598813'), '794598813');
	assert.equal(sirenOf('000000000'), null);
	assert.equal(sirenOf('12345'), null);
	assert.equal(sirenOf(undefined), null);
});

test('get_french_company_siren reads the register, without sole traders or persons', async () => {
	const { answer, urls } = await call('get_french_company_siren', { name: 'Doctolib SAS' }, {
		'recherche-entreprises': { results: [ROW(), ROW({ siren: '111111111', nature_juridique: '1000' }), ROW({ siren: '222222222', statut_diffusion: 'P' }), ROW({ siren: '333333333', nom_complet: 'OTHER' })] }
	});
	assertFact(answer);
	assert.match(urls[0], /est_entrepreneur_individuel=false/);
	assert.match(urls[0], /q=doctolib&/);
	assert.deepEqual(answer.structuredContent.fait.companies.map((c) => c.siren), ['794598813']);
	assert.match(answer.content[0].text, /794598813 DOCTOLIB, 92300 LEVALLOIS-PERRET \(active, created 2013-07-15\)/);
});

test('get_french_company_siren refuses a SIREN, a one-letter name, and says when nothing matches', async () => {
	assert.match((await call('get_french_company_siren', { name: '794598813' }, {})).answer.content[0].text, /already a company number/);
	const short = await call('get_french_company_siren', { name: 'x' }, {});
	assert.equal(short.answer.isError, true);
	assert.equal(short.urls.length, 0);
	const none = await call('get_french_company_siren', { name: 'Nowhere' }, { 'recherche-entreprises': { results: [] } });
	assert.match(none.answer.content[0].text, /No French company/);
});

test('get_french_company_profile serves a company and never a sole trader', async () => {
	const { answer } = await call('get_french_company_profile', { siren: '794 598 813' }, { 'recherche-entreprises': { results: [ROW()] } });
	assertFact(answer);
	assert.equal(answer.structuredContent.fait.legal_form, 'SAS');
	assert.equal(answer.structuredContent.fait.page_url, 'https://auregistre.fr/entreprise/doctolib-794598813');
	const person = await call('get_french_company_profile', { siren: '810029421' }, { 'recherche-entreprises': { results: [ROW({ siren: '810029421', nature_juridique: '1000' })] } });
	assert.match(person.answer.content[0].text, /sole trader/);
	assert.equal(person.answer.isError, true);
});

test('a register that does not answer is a tool error, not a crash', async () => {
	const { answer } = await call('get_french_company_profile', { siren: '794598813' }, { 'recherche-entreprises': [503, {}] });
	assert.match(answer.content[0].text, /did not answer/);
});

test('get_french_company_timeline reads the REST timeline and keeps the envelope out of the fact', async () => {
	const body = {
		siren: '552081317',
		legal_name: 'EDF',
		timeline: [{ field: 'share_capital', label: 'Share capital', changes: 1, first_known: { date: '2008-04-02', value: '1 €' }, current: { date: '2023-10-15', value: '2 €' }, history: [{ date: '2008-04-02', value: '1 €' }, { date: '2023-10-15', value: '2 €' }] }],
		proceedings: [{ date: '2026-07-22', title: 'Jugement d ouverture', status: 'receivership' }],
		insolvency: { status: 'receivership', since: '2026-07-22' },
		...ENVELOPE
	};
	const { answer, urls } = await call('get_french_company_timeline', { siren: '552081317' }, { '/api/company/552081317/timeline': body, 'recherche-entreprises': { results: [ROW({ siren: '552081317' })] } });
	assertFact(answer);
	assert.equal(urls[0], 'https://auregistre.fr/api/company/552081317/timeline');
	assert.equal(answer.structuredContent.fait.attribution, undefined);
	assert.equal(answer.structuredContent.date, '2026-12-17');
	assert.match(answer.content[0].text, /2023-10-15 {2}2 € {2}\(current\)/);
	assert.match(answer.content[0].text, /Insolvency now: receivership since 2026-07-22/);
});

test('an API refusal comes back in the API words', async () => {
	const { answer } = await call('get_french_company_timeline', { siren: '810029421' }, {
		'/timeline': [404, { title: 'Not found', detail: 'This company has been withdrawn at the request of a person it names.', status: 404 }]
	});
	assert.equal(answer.isError, true);
	assert.equal(answer.content[0].text, 'Not found. This company has been withdrawn at the request of a person it names.');
});

test('a bad SIREN is refused before any call', async () => {
	for (const name of ['get_french_company_timeline', 'get_french_company_financials', 'get_french_company_ademe_grants', 'get_french_company_state_aid', 'get_french_company_certifications', 'get_french_company_officers_insolvencies', 'get_french_company_profile']) {
		const { answer, urls } = await call(name, { siren: 'abc' }, {});
		assert.equal(answer.isError, true, name);
		assert.equal(urls.length, 0, name);
	}
});

test('get_french_company_financials says the perimeter', async () => {
	const body = { siren: '552081317', statements: [{ fiscal_year: '2024', fiscal_year_end: '2024-12-31', perimeter: 'group', revenue: { value: 1000, currency: 'EUR' }, revenue_change_percent: -2, ebitda: { value: 10, currency: 'EUR' }, net_income: { value: 5, currency: 'EUR' } }], ...ENVELOPE };
	const { answer } = await call('get_french_company_financials', { siren: '552081317' }, { '/financials': body });
	assertFact(answer);
	assert.match(answer.content[0].text, /2024 \(group, closed 2024-12-31\): revenue 1,000 EUR \(-2%\)/);
});

test('get_french_company_ademe_grants lists the grants and how many are shown', async () => {
	const body = { siren: '552081317', grants: [{ date: '2026-11-16', amount: { value: 22500, currency: 'EUR' }, purpose: 'Study', scheme: 'Scheme', decision_reference: '26GAD0148' }], coverage: { grants_total: 17, grants_served: 1 }, page: 'https://auregistre.fr/aides-ademe', ...ENVELOPE };
	const { answer, urls } = await call('get_french_company_ademe_grants', { siren: '552081317' }, { '/grants': body });
	assertFact(answer);
	assert.equal(urls[0], 'https://auregistre.fr/api/company/552081317/grants');
	assert.match(answer.content[0].text, /1 of 17 shown/);
	assert.match(answer.content[0].text, /2026-11-16: 22,500 EUR, Study/);
});

test('get_french_company_state_aid lists the aid', async () => {
	const body = { siren: '552081317', state_aid: [{ granted_on: '2026-06-25', amount: { value: 878400, currency: 'EUR' }, objective: 'Environment', instrument: 'Grant', granting_authority: 'Ministry', scheme: { number: 'SA.1' }, reference: 'TM-1' }], coverage: { aid_total: 70, aid_served: 1 }, ...ENVELOPE };
	const { answer, urls } = await call('get_french_company_state_aid', { siren: '552081317' }, { '/state-aid': body });
	assertFact(answer);
	assert.equal(urls[0], 'https://auregistre.fr/api/company/552081317/state-aid');
	assert.match(answer.content[0].text, /2026-06-25: 878,400 EUR, Environment, by Ministry/);
});

test('get_french_company_certifications lists register events with their proof', async () => {
	const body = { siren: '552032534', events: [{ date: '2026-03-01', event: 'Entree RGE', register: 'RGE', source_url: null, proof: { day: '2026-03-01', sha256: 'ab', verify_url: 'https://x' } }], coverage: { registers: ['RGE'], events_total: 1, computed_on: '2026-12-14' }, page: 'https://p', ...ENVELOPE };
	const { answer } = await call('get_french_company_certifications', { siren: '552032534' }, { '/certifications': body });
	assertFact(answer);
	assert.match(answer.content[0].text, /2026-03-01 RGE: Entree RGE \(proof ab, https:\/\/x\)/);
});

test('get_french_company_officers_insolvencies reads the company address', async () => {
	const body = { siren: '794598813', officers: [{ name: 'A B', role: 'Gérant', insolvency_history: { count: 1, companies: [{ name: 'X', siren: '123456789', procedure: 'judicial_liquidation', date: '2020-01-01', url: 'https://u' }] } }], ...ENVELOPE };
	const { answer, urls } = await call('get_french_company_officers_insolvencies', { siren: '794598813' }, { '/api/company/794598813': body, 'recherche-entreprises': { results: [ROW()] } });
	assertFact(answer);
	assert.equal(urls[1], 'https://auregistre.fr/api/company/794598813');
	const person = await call('get_french_company_officers_insolvencies', { siren: '794598813' }, { '/api/company/794598813': body, 'recherche-entreprises': { results: [ROW({ nature_juridique: '1000' })] } });
	assert.equal(person.answer.isError, true);
	assert.equal(person.urls.length, 1, 'the officers of a sole trader are not even read');
	assert.match(answer.content[0].text, /1 other company in insolvency: X \(123456789\) judicial_liquidation on 2020-01-01/);
});

test('get_french_company_announcements watches the valid SIREN and says which were not', async () => {
	const body = { since: '2026-09-01', companies: [{ siren: '552081317', legal_name: 'EDF', city: '75008 Paris', changes: [{ date: '2026-09-15', published_on: '2026-09-15', title: 'Changement', details: ['Arrivée'], source: 'https://s' }] }], ...ENVELOPE };
	const { answer, urls } = await call('get_french_company_announcements', { siren: ['552 081 317', 'abc'], since: '2026-09-01' }, { '/api/changes': body });
	assertFact(answer);
	assert.match(urls[0], /siren=552081317&since=2026-09-01/);
	assert.match(answer.content[0].text, /1 of 1 company moved/);
	assert.match(answer.content[0].text, /Not looked at, these are not SIREN: abc/);
});

test('get_french_company_announcements refuses an empty list, more than 20, and a bad date', async () => {
	assert.match((await call('get_french_company_announcements', { siren: [] }, {})).answer.content[0].text, /No company/);
	const many = Array.from({ length: 21 }, () => '552081317');
	assert.match((await call('get_french_company_announcements', { siren: many }, {})).answer.content[0].text, /at most 20/);
	assert.match((await call('get_french_company_announcements', { siren: ['552081317'], since: 'yesterday' }, {})).answer.content[0].text, /not a date/);
});

const TREND = {
	scope: { kind: 'department', code: '49', name: 'Maine-et-Loire', page_url: 'https://auregistre.fr/defaillances/departement/maine-et-loire' },
	window: { from: '2025-12', to: '2026-11', openings: 721 },
	reference: { from: '2024-12', to: '2025-11', openings: 669 },
	change_percent: 7.8,
	monthly: [{ month: '2024-12', openings: 51 }],
	by_nature: [{ nature: 'liquidation', openings: 442 }],
	...ENVELOPE
};

test('get_french_company_insolvency_trend answers the structured trend its schema declares', async () => {
	const { answer, urls } = await call('get_french_company_insolvency_trend', { department: '49' }, { '/api/insolvencies/department/49': TREND });
	assertFact(answer);
	assert.equal(urls[0], 'https://auregistre.fr/api/insolvencies/department/49');
	assert.deepEqual(answer.structuredContent.fait.scope, { kind: 'department', code: '49', name: 'Maine-et-Loire' });
	assert.equal(answer.structuredContent.fait.page_url, TREND.scope.page_url);
	assert.match(answer.content[0].text, /721 openings, against 669 .* \(\+7\.8%\)/);
	assert.equal(answer.content.length, 1, 'the text carries every number, the JSON is not sent twice');
});

test('get_french_company_insolvency_trend reads France, a trade, and refuses both scopes at once', async () => {
	assert.equal((await call('get_french_company_insolvency_trend', {}, { '/api/insolvencies': TREND })).urls[0], 'https://auregistre.fr/api/insolvencies');
	assert.equal((await call('get_french_company_insolvency_trend', { trade: 'Plomberie' }, { '/trade/': TREND })).urls[0], 'https://auregistre.fr/api/insolvencies/trade/plomberie');
	assert.match((await call('get_french_company_insolvency_trend', { trade: 'astronaut' }, {})).answer.content[0].text, /not one of the trades/);
	assert.match((await call('get_french_company_insolvency_trend', { department: '49', trade: 'bar' }, {})).answer.content[0].text, /at most one/);
});

test('a network failure is a tool error, not a crash', async () => {
	const down = async () => {
		throw new Error('offline');
	};
	const answer = await runTool({ name: 'get_french_company_timeline', arguments: { siren: '552081317' } }, { fetch: down });
	assert.equal(answer.isError, true);
	assert.match(answer.content[0].text, /offline/);
});

test('an unknown tool is refused', async () => {
	assert.match((await runTool({ name: 'search_people' })).content[0].text, /Unknown tool/);
});

const PERSON = 'DUPONT Jeanne';
const MOVE = { published_on: '2026-12-01', title: 'Modification', source: 'https://s', details: [`Départ\u00A0: ${PERSON}, Gérant`], field_changes: [{ field: 'legal_name', before: PERSON, after: 'X' }] };
const HISTORY = {
	siren: '552081317',
	legal_name: PERSON,
	city: 'ROUBAIX',
	timeline: [
		{ field: 'legal_name', label: 'Legal name', changes: 1, history: [{ date: '2020-01-01', value: PERSON }] },
		{ field: 'share_capital', label: 'Share capital', changes: 39, history: Array.from({ length: 40 }, (_, i) => ({ date: '2020-01-01', value: `v${i}` })) }
	],
	proceedings: [{ date: '2021-04-14', title: 'Liquidation', appointee: { office: 'SELARL ALPHA', person: PERSON } }],
	insolvency: null,
	trademarks: [{ name: PERSON, number: '1' }],
	...ENVELOPE
};
const register = (over) => ({ results: [ROW({ siren: '552081317', ...over })] });

test('a sole trader is never named, in the text or in the fact, whether the register says so or stays silent', async () => {
	for (const answered of [register({ nature_juridique: '1000' }), [503, {}]]) {
		const timeline = await call('get_french_company_timeline', { siren: '552081317' }, { '/timeline': HISTORY, 'recherche-entreprises': answered });
		const watched = { since: '2026-11-22', companies: [{ siren: '552081317', legal_name: PERSON, city: 'ROUBAIX', changes: [MOVE] }], ...ENVELOPE };
		const announcements = await call('get_french_company_announcements', { siren: ['552081317'] }, { '/api/changes': watched, 'recherche-entreprises': answered });
		for (const { answer } of [timeline, announcements]) {
			assertFact(answer);
			assert.doesNotMatch(JSON.stringify(answer), /DUPONT|ROUBAIX/);
			assert.match(answer.content[0].text, /name and address are not served here/);
		}
		assert.match(timeline.answer.content[0].text, /2021-04-14 Liquidation/);
	}
});

test('a company keeps its name, not the persons its announcements carry', async () => {
	const watched = { since: '2026-11-22', companies: [{ siren: '552081317', legal_name: 'EDF', changes: [{ ...MOVE, field_changes: [] }] }], ...ENVELOPE };
	const { answer } = await call('get_french_company_announcements', { siren: ['552081317'] }, { '/api/changes': watched, 'recherche-entreprises': register() });
	assert.doesNotMatch(JSON.stringify(answer), /DUPONT/);
	assert.match(answer.content[0].text, /EDF[\s\S]*Départ, Gérant/);
});

test('a long field is cut with its count, and comes whole when asked', async () => {
	const routes = { '/timeline': { ...HISTORY, legal_name: 'EDF' }, 'recherche-entreprises': register() };
	const cut = (await call('get_french_company_timeline', { siren: '552081317' }, routes)).answer;
	assert.match(cut.content[0].text, /28 intermediate values omitted: call again with field "share_capital"/);
	assert.equal(cut.structuredContent.fait.timeline[1].history.length, 12);
	const whole = (await call('get_french_company_timeline', { siren: '552081317', field: 'share_capital' }, routes)).answer;
	assert.equal(whole.structuredContent.fait.timeline[0].history.length, 40);
	assert.match((await call('get_french_company_timeline', { siren: '552081317', field: 'capital' }, {})).answer.content[0].text, /share_capital/);
});

test('the accounts give five years, name the others, and flag a filing in thousands', async () => {
	const statements = Array.from({ length: 8 }, (_, i) => ({
		fiscal_year: String(2025 - i),
		fiscal_year_end: `${2025 - i}-12-31`,
		perimeter: 'group',
		ratios: { current_ratio: 84.6, liquidity_ratio_percent: 84.6 },
		...(i === 1 ? { amounts_suspected_in_thousands: true } : {})
	}));
	const routes = { '/financials': { siren: '552081317', statements, ...ENVELOPE } };
	const { answer } = await call('get_french_company_financials', { siren: '552081317' }, routes);
	assert.equal(answer.structuredContent.fait.statements.length, 5);
	assert.match(answer.content[0].text, /\(2020, 2019, 2018\): call again with years 8/);
	assert.match(answer.content[0].text, /liquidity \(current assets\/current liabilities\) 84\.6 %/);
	assert.equal(answer.content[0].text.match(/SUSPECT UNIT/g).length, 1);
	assert.doesNotMatch(JSON.stringify(answer), /current_ratio/);
	assert.match((await call('get_french_company_financials', { siren: '552081317', years: 2024 }, {})).answer.content[0].text, /from 1 to 20/);
});

test('the largest company of a name shows even ranked after the fifth', async () => {
	const small = Array.from({ length: 6 }, (_, i) => ROW({ siren: `10000000${i}`, nombre_etablissements: 1 }));
	const { answer } = await call('get_french_company_siren', { name: 'Doctolib' }, { 'recherche-entreprises': { results: [...small, ROW({ nombre_etablissements: 812 })] } });
	assert.equal(answer.structuredContent.fait.companies.length, 5);
	assert.equal(answer.structuredContent.fait.companies[4].siren, '794598813');
	assert.match(answer.content[0].text, /2 more of the first 25/);
});

test('a day that does not exist is refused', async () => {
	assert.match((await call('get_french_company_announcements', { siren: ['552081317'], since: '2026-02-31' }, {})).answer.content[0].text, /not a date/);
});

const EMEIS = ROW({ siren: '401251566', nom_complet: 'EMEIS', nom_raison_sociale: 'EMEIS' });
const GROUP = (over = {}) => ({ registre: '401251566', commercant: 'ORPEA', n: 114, last: '2024-04-26T00:00:00+00:00', ...over });
const askOrpea = (results, row = EMEIS) =>
	call('get_french_company_siren', { name: 'Orpea' }, { 'q=orpea': { results: [] }, 'recherche-entreprises': { results: [row] }, 'bodacc-datadila': results });

test('a former name gives the company under its name of today', async () => {
	const { answer, urls } = await askOrpea({ results: [GROUP(), GROUP({ registre: '481588549', commercant: 'ORPEA DEV' })] });
	assertFact(answer);
	const [found] = answer.structuredContent.fait.found_in_gazette;
	assert.equal(found.name, 'EMEIS');
	assert.equal(found.published_as, 'ORPEA');
	assert.match(answer.content[0].text, /401251566 EMEIS.*published as "ORPEA", last on 2024-04-26/);
	const gazette = new URL(urls.find((u) => u.includes('bodacc-datadila')));
	assert.ok(!gazette.searchParams.get('where').includes('vente'), 'a sale quotes the seller too');
});

test('neither a person nor a lone announcement comes out of the gazette, a silent gazette is said', async () => {
	const person = await askOrpea({ results: [GROUP()] }, { ...EMEIS, nature_juridique: '1000' });
	assert.equal(person.answer.isError, true);
	assert.equal((await askOrpea({ results: [GROUP({ n: 1 })] })).answer.isError, true);
	const silent = await call('get_french_company_siren', { name: 'Doctolib' }, { 'recherche-entreprises': { results: [ROW()] }, 'bodacc-datadila': [503, {}] });
	assertFact(silent.answer);
	assert.match(silent.answer.content[0].text, /Former names could not be read/);
	assert.equal(silent.answer.structuredContent.fait.found_in_gazette, null);
});

test('a profile says the insolvency in force, and never claims an absence it did not read', async () => {
	const profile = async (body) =>
		(await call('get_french_company_profile', { siren: '794598813' }, { 'recherche-entreprises': { results: [ROW()] }, ...(body ? { '/timeline': body } : {}) })).answer.content[0].text;
	const base = { ...ENVELOPE, siren: '794598813', timeline: [], proceedings: [] };
	assert.match(await profile({ ...base, insolvency: { status: 'liquidation', since: '2021-04-14' }, coverage: { complete: true } }), /liquidation, since 2021-04-14\. The register keeps it active/);
	assert.match(await profile({ ...base, insolvency: null, coverage: { complete: true } }), /none in force on record/);
	assert.match(await profile({ ...base, insolvency: null, coverage: { complete: false } }), /nothing can be said here/);
	assert.match(await profile([503, { title: 'Upstream', status: 503 }]), /nothing can be said here/);
	assert.match(await profile(null), /none in force on record/, 'a company the gazette never described');
});
