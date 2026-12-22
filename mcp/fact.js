/**
 * A tool answer as a fingerprinted fact: the fact, its source, the day the
 * source was read, and a SHA-256 of the three that anyone can recompute.
 */
import { createHash } from 'node:crypto';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The API envelope is not part of the fact: it is already in the text, and the fact must hash the same for anyone who rereads the source. */
const API_ENVELOPE = new Set(['attribution', 'served_by', 'terms', 'documentation', 'notice']);

const today = () => new Date().toISOString().slice(0, 10);

/** JSON where key order does not count, so two readers holding the same fact get the same fingerprint. */
export function canonicalJson(value) {
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
	if (value !== null && typeof value === 'object') {
		const entries = Object.entries(value)
			.filter(([, v]) => v !== undefined)
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
			.map(([key, v]) => `${JSON.stringify(key)}:${canonicalJson(v)}`);
		return `{${entries.join(',')}}`;
	}
	return JSON.stringify(value) ?? 'null';
}

/** `sha256:<hex>` of the canonical JSON of `{ fait, source, date }`. */
export function fingerprint({ fait, source, date }) {
	return `sha256:${createHash('sha256').update(canonicalJson({ fait, source, date })).digest('hex')}`;
}

/** The fact, source and day of an API body: every source is named, the address is the first one's, the day is when it was read. */
export function factOfBody(body, fait = Object.fromEntries(Object.entries(body).filter(([key]) => !API_ENVELOPE.has(key)))) {
	const attributions = Array.isArray(body.attribution) ? body.attribution : [];
	const names = attributions.map((a) => a.name).filter((n) => typeof n === 'string');
	const first = attributions[0] ?? {};
	const read = typeof first.retrieved === 'string' ? first.retrieved.slice(0, 10) : '';
	return {
		fait,
		source: { nom: names.length > 0 ? names.join(' and ') : 'BODACC', url: typeof first.url === 'string' ? first.url : 'https://www.bodacc.fr' },
		date: ISO_DAY.test(read) ? read : today()
	};
}

/** A fact read today from a source the package called itself. */
export const factOfToday = (fait, source) => ({ fait, source, date: today() });

/** The MCP tool result: the text the model reads, the ready citation, and the same as structured content. `cite` stays out of the fingerprint. */
export function factResult(fact, text, cite) {
	const snapshot = JSON.parse(JSON.stringify({ fait: fact.fait, source: fact.source, date: fact.date }));
	const empreinte = fingerprint(snapshot);
	const proof = `Source: ${snapshot.source.nom}, ${snapshot.source.url}, read on ${snapshot.date}. Fingerprint ${empreinte} (SHA-256 of the canonical JSON of fact, source and date).`;
	return { content: [{ type: 'text', text: `${text}\n\nCite as: ${cite}\n${proof}` }], structuredContent: { ...snapshot, empreinte, cite } };
}

/** A refusal the model can read and act on. */
export const toolError = (text) => ({ content: [{ type: 'text', text }], isError: true });
