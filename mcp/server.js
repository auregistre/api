/**
 * The auregistre MCP server over stdio.
 *
 * It answers initialize, ping and tools/list itself, from the catalogue in
 * tools.json, and runs each tools/call on the hosted endpoint
 * https://auregistre.fr/mcp, which reads the registers. Nothing to configure:
 * no key, no account.
 */
import { readFileSync } from 'node:fs';
import { BASE_URL } from '../index.js';

const CATALOG = JSON.parse(readFileSync(new URL('./tools.json', import.meta.url), 'utf8'));
const { version: VERSION } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

/** Protocol versions this server speaks, newest first. */
export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

/** The tools listed by tools/list: every one only reads public data. */
export const TOOL_DEFINITIONS = CATALOG.tools;
export const INSTRUCTIONS = CATALOG.instructions;
export const ENDPOINT = `${BASE_URL}/mcp`;

const result = (id, value) => ({ jsonrpc: '2.0', id, result: value });
const failure = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
const toolError = (text) => ({ content: [{ type: 'text', text }], isError: true });

/** Run one tool on the hosted endpoint; a failure comes back as a tool error, not a protocol error. */
export async function runTool(params = {}, { fetch: doFetch = fetch } = {}) {
	if (!TOOL_DEFINITIONS.some((tool) => tool.name === params.name)) return toolError(`Unknown tool: ${params.name}`);
	try {
		const response = await doFetch(ENDPOINT, {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': `auregistre-npm/${VERSION}` },
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: params.name, arguments: params.arguments ?? {} } })
		});
		const answer = await response.json();
		if (answer.error) return toolError(answer.error.message);
		return answer.result;
	} catch (error) {
		return toolError(`auregistre.fr did not answer: ${error.message}`);
	}
}

/** Answer one JSON-RPC message; returns the messages to write back (none for a notification). */
export async function handle(message, options) {
	const { id, method, params } = message ?? {};
	if (id === undefined || id === null) return [];
	switch (method) {
		case 'initialize': {
			const asked = params?.protocolVersion;
			return [
				result(id, {
					protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
					capabilities: { tools: { listChanged: false } },
					serverInfo: { name: 'auregistre', title: 'auregistre', version: VERSION },
					instructions: INSTRUCTIONS
				})
			];
		}
		case 'ping':
			return [result(id, {})];
		case 'tools/list':
			return [result(id, { tools: TOOL_DEFINITIONS })];
		case 'tools/call':
			return [result(id, await runTool(params, options))];
		default:
			return [failure(id, -32601, `Method not found: ${method}`)];
	}
}
