import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { handle, TOOL_DEFINITIONS, PROTOCOL_VERSIONS } from '../mcp/server.js';
import { TOOLS } from '../mcp/run.js';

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

test('every listed tool is implemented in this package', () => {
	assert.deepEqual(TOOL_DEFINITIONS.map((t) => t.name).sort(), Object.keys(TOOLS).sort());
});

test('a notification gets no answer, an unknown method a JSON-RPC error', async () => {
	assert.deepEqual(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), []);
	const [reply] = await handle({ jsonrpc: '2.0', id: 3, method: 'resources/read' });
	assert.equal(reply.error.code, -32601);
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
