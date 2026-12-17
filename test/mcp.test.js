import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { handle, runTool, TOOL_DEFINITIONS, ENDPOINT, PROTOCOL_VERSIONS } from '../mcp/server.js';

/** A fetch that records the request and answers the JSON it is told. */
function fakeFetch(answer) {
	const calls = [];
	const doFetch = async (url, init) => {
		calls.push({ url, body: JSON.parse(init.body) });
		return new Response(JSON.stringify(answer), { headers: { 'content-type': 'application/json' } });
	};
	return { doFetch, calls };
}

test('initialize answers the version the client asked for, when spoken', async () => {
	const [reply] = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
	assert.equal(reply.result.protocolVersion, '2025-06-18');
	assert.equal(reply.result.serverInfo.name, 'auregistre');
	assert.ok(reply.result.instructions.includes('BODACC'));
});

test('initialize falls back to the newest version it speaks', async () => {
	const [reply] = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '1999-01-01' } });
	assert.equal(reply.result.protocolVersion, PROTOCOL_VERSIONS[0]);
});

test('tools/list serves ten read-only tools, each with a title and a schema', async () => {
	const [reply] = await handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
	assert.equal(reply.result.tools.length, 10);
	for (const tool of reply.result.tools) {
		assert.ok(tool.title, tool.name);
		assert.equal(tool.inputSchema.type, 'object', tool.name);
		assert.equal(tool.annotations.readOnlyHint, true, tool.name);
		assert.equal(tool.annotations.destructiveHint, false, tool.name);
	}
});

test('a notification gets no answer, an unknown method a JSON-RPC error', async () => {
	assert.deepEqual(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), []);
	const [reply] = await handle({ jsonrpc: '2.0', id: 3, method: 'resources/read' });
	assert.equal(reply.error.code, -32601);
});

test('tools/call runs the tool on the hosted endpoint with its arguments', async () => {
	const { doFetch, calls } = fakeFetch({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'ok' }] } });
	const answer = await runTool({ name: 'get_french_company_profile', arguments: { siren: '794598813' } }, { fetch: doFetch });
	assert.equal(calls[0].url, ENDPOINT);
	assert.deepEqual(calls[0].body.params, { name: 'get_french_company_profile', arguments: { siren: '794598813' } });
	assert.equal(answer.content[0].text, 'ok');
});

test('an unknown tool is refused without a call', async () => {
	const { doFetch, calls } = fakeFetch({});
	const answer = await runTool({ name: 'search_people' }, { fetch: doFetch });
	assert.equal(answer.isError, true);
	assert.equal(calls.length, 0);
});

test('a protocol error or a network failure becomes a tool error', async () => {
	const { doFetch } = fakeFetch({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'Invalid SIREN' } });
	assert.deepEqual(await runTool({ name: TOOL_DEFINITIONS[0].name }, { fetch: doFetch }), { content: [{ type: 'text', text: 'Invalid SIREN' }], isError: true });
	const down = async () => {
		throw new Error('offline');
	};
	const answer = await runTool({ name: TOOL_DEFINITIONS[0].name }, { fetch: down });
	assert.match(answer.content[0].text, /offline/);
});

test('the bin speaks MCP on stdio', async () => {
	const child = spawn(process.execPath, [new URL('../bin/auregistre.js', import.meta.url).pathname, 'mcp']);
	const lines = [];
	child.stdout.on('data', (chunk) => lines.push(...chunk.toString().trim().split('\n')));
	child.stdin.write('not json\n{"jsonrpc":"2.0","id":7,"method":"ping"}\n');
	child.stdin.end();
	await new Promise((resolve) => child.on('close', resolve));
	assert.deepEqual(JSON.parse(lines[0]), { jsonrpc: '2.0', id: 7, result: {} });
});
