// Offline tests for the Archetype HTTP client: `npm test`. fetch is faked, so no key is needed.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { EMBED_DIM, OmegaSession, apiBase, queryNewton } from '../src/lib/inference-client.js';

const realFetch = globalThis.fetch;
afterEach(() => (globalThis.fetch = realFetch));

// Answers each call with the next reply and records what was sent.
function fakeFetch(...replies) {
	const calls = [];
	globalThis.fetch = async (url, init) => {
		calls.push({ url, headers: init.headers, body: init.body && JSON.parse(init.body) });
		const { status = 200, body } = replies.shift();
		return new Response(JSON.stringify(body), { status });
	};
	return calls;
}

const embedding = (channels) => ({
	body: { response: { success: true, response: [new Array(channels * EMBED_DIM).fill(0.5)] } }
});
const ended = { status: 409, body: { errors: [{ code: 'session_not_running' }] } };
const omega = () => new OmegaSession({ endpoint: 'https://x.test', apiKey: 'k', windowSize: 4 });
const window = [
	[1, 2, 3, 4],
	[5, 6, 7, 8]
];

test('every endpoint form resolves to /api', () => {
	for (const e of [
		'https://x.test',
		'https://x.test/',
		'https://x.test/api',
		'https://x.test/api/lens'
	])
		assert.equal(apiBase(e), 'https://x.test/api');
	assert.throws(() => apiBase(''));
});

test('one session, all channels in one query, every call named agent_skills', async () => {
	const calls = fakeFetch({ body: { id: 's1' } }, embedding(2), { body: {} });
	const session = omega();
	assert.equal((await session.embed(window)).length, 2 * EMBED_DIM);
	await session.close();
	assert.deepEqual(
		calls.map((c) => c.url.replace('https://x.test/api/inference/sessions', '')),
		['', '/s1/query', '/s1/cancel']
	);
	assert.deepEqual(calls[0].body.values, { window_size: 4, step_size: 4 });
	assert.deepEqual(calls[1].body.events[0].event_data.contents, window);
	for (const c of calls) assert.equal(c.headers['X-Atai-Client'], 'agent_skills');
});

test('an ended session is reopened once', async () => {
	const calls = fakeFetch({ body: { id: 's1' } }, ended, { body: { id: 's2' } }, embedding(2));
	await omega().embed(window);
	assert.ok(calls.at(-1).url.endsWith('/s2/query'));
});

test('a window of the wrong length is refused before any call', async () => {
	const calls = fakeFetch();
	await assert.rejects(omega().embed([[1, 2, 3]]));
	assert.equal(calls.length, 0);
});

test('Newton C text goes to the Inference API', async () => {
	const calls = fakeFetch({ body: { response: { response: ['hello'] } } });
	const reply = await queryNewton({
		endpoint: 'https://x.test',
		apiKey: 'k',
		query: 'q',
		instructionPrompt: 'i'
	});
	assert.equal(reply, 'hello');
	assert.equal(calls[0].url, 'https://x.test/api/inference/query');
	assert.equal(calls[0].body.model, 'newton-c-2.6');
	assert.equal(calls[0].body.instruction_prompt, 'i');
});
