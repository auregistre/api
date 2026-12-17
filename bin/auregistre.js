#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { handle } from '../mcp/server.js';

const USAGE = `auregistre mcp   MCP server on stdio (10 read-only tools on French companies, no key)

In code: import { timeline, financials, changes, insolvencies } from 'auregistre'`;

const [command] = process.argv.slice(2);

if (command === 'mcp') {
	let queue = Promise.resolve();
	createInterface({ input: process.stdin }).on('line', (line) => {
		if (!line.trim()) return;
		queue = queue.then(async () => {
			let message;
			try {
				message = JSON.parse(line);
			} catch {
				return;
			}
			for (const reply of await handle(message)) process.stdout.write(`${JSON.stringify(reply)}\n`);
		});
	});
} else {
	console.log(USAGE);
	process.exit(command ? 2 : 0);
}
