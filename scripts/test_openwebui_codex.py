"""Offline lifecycle and protocol tests. Never spawns a real CLI."""
import asyncio
import types
import unittest

from openwebui_codex import CodexPool, knowledge_passage


CONNECTION = dict(id='workstation-local', key='test-only', url='http://127.0.0.1:47832')


class Transport:
    def __init__(self, url=CONNECTION['url'], key=CONNECTION['key']):
        self.url, self.headers = url, {'Authorization': 'Bearer ' + key}
        self.ready = asyncio.Event()
        self.closed, self.failure, self.started = False, None, False

    @classmethod
    async def resolve(cls, request, user, metadata):
        return cls(**request)

    async def start(self, provider, options):
        self.started = True
        self.ready.set()
        self.options = options

    def raise_if_failed(self):
        if self.failure:
            raise self.failure

    async def close(self):
        self.closed = True


class Client:
    def __init__(self, raw):
        self.raw = raw
        self.reader = None
        self.requests = []
        self.events = asyncio.Queue()

    async def start(self):
        if self.reader:
            raise AssertionError('double initialize')
        self.reader = asyncio.get_running_loop().create_future()

    async def request(self, method, params):
        self.requests.append((method, params))
        if method == 'turn/start':
            return {'turn': {'id': 'turn'}}
        return {'thread': {'id': params.get('threadId', 'thread')}}

    async def close(self):
        if self.reader:
            self.reader.cancel()


class PoolTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.runner = types.SimpleNamespace(TerminalTransport=Transport)
        self.codex = types.SimpleNamespace(CodexAppServer=Client)
        self.pool = CodexPool()
        self.pool.install(self.runner, self.codex, CONNECTION)
        self.addAsyncCleanup(self.pool.close)

    async def resolve(self, user='owner', chat='conversation', terminal=CONNECTION['id'], **options):
        return await self.runner.TerminalTransport.resolve(options, types.SimpleNamespace(id=user),
            {'chat_id': chat, 'terminal_id': terminal})

    async def turn(self, passage='sample one', resume='thread', status='completed',
                   user='owner', chat='conversation', cwd='/work', model='gpt', rules='cite results'):
        t = await self.resolve(user, chat)
        instructions = rules + '\n' + passage
        with knowledge_passage(passage):
            await t.start('codex', dict(model=model, cwd=cwd, instructions=instructions, resume=resume))
        client = self.codex.CodexAppServer(t)
        await client.start()
        method = 'thread/resume' if resume else 'thread/start'
        params = dict(developerInstructions=instructions, sandbox='workspace-write', approvalPolicy='untrusted')
        if resume:
            params.update(threadId=resume)
        await client.request(method, params)
        await client.request('turn/start', dict(input=[{'type': 'text', 'text': 'test'}], effort='low'))
        if status:
            await t.session.client.events.put({'method': 'turn/completed', 'params': {
                'threadId': resume or 'thread', 'turn': {'id': 'turn', 'status': status},
            }})
            await client.events.get()
        await client.close()
        await t.close()
        return t

    async def test_history_keeps_connection_but_retrieved_text_is_always_fresh(self):
        first = await self.turn(resume=None)
        second = await self.turn('sample two')
        self.assertIs(first.session, second.session)
        self.assertFalse(first.warm)
        self.assertTrue(second.warm)
        calls = second.session.client.requests
        self.assertEqual([c[0] for c in calls], ['thread/start', 'turn/start', 'thread/resume', 'turn/start'])
        self.assertEqual(calls[0][1]['developerInstructions'], calls[2][1]['developerInstructions'])
        self.assertNotIn('sample', calls[2][1]['developerInstructions'])
        self.assertEqual(calls[2][1]['threadId'], 'thread')
        self.assertTrue(calls[2][1]['excludeTurns'])
        self.assertEqual(calls[2][1]['approvalPolicy'], 'untrusted')
        self.assertEqual(calls[2][1]['sandbox'], 'workspace-write')
        self.assertEqual(calls[3][1]['additionalContext']['knowledge']['value'], 'sample two')
        self.assertEqual(calls[3][1]['additionalContext']['knowledge']['kind'], 'untrusted')
        self.assertEqual(calls[3][1]['effort'], 'low')

    async def test_identity_model_cwd_and_verified_thread_must_match(self):
        for change in (dict(chat='other'), dict(user='guest'), dict(cwd='/other'),
                       dict(model='other'), dict(resume=None), dict(resume='another'),
                       dict(rules='different instructions')):
            with self.subTest(change=change):
                first = await self.turn(resume=None)
                other = await self.turn(**change)
                self.assertIsNot(first.raw, other.raw)
                self.assertLessEqual(len(self.pool.idle), self.pool.limit)

    async def test_failed_cancelled_or_disconnected_client_is_not_reused(self):
        for status in ('failed', 'interrupted', None):
            first = await self.turn(status=status)
            next_turn = await self.turn()
            self.assertIsNot(first.raw, next_turn.raw)
        next_turn.raw.failure = ConnectionError('lost')
        last = await self.turn()
        self.assertFalse(last.warm)
        await self.pool.close()
        self.assertTrue(last.raw.closed)
        self.assertTrue(next_turn.raw.closed)
        self.assertIs(self.runner.TerminalTransport, Transport)
        self.assertIs(self.codex.CodexAppServer, Client)

    async def test_timeout_closes_process_and_recovers_saved_thread(self):
        self.pool.ttl = .01
        first = await self.turn(resume=None)
        await asyncio.sleep(.04)
        self.assertTrue(first.raw.closed)
        self.assertFalse(self.pool.idle)
        next_turn = await self.turn()
        self.assertFalse(next_turn.warm)
        self.assertEqual(next_turn.session.client.requests[0][0], 'thread/resume')

    async def test_only_the_two_most_recently_used_chats_stay_alive(self):
        first = await self.turn(chat='a', resume=None)
        second = await self.turn(chat='b', resume=None)
        self.assertTrue((await self.turn(chat='a')).warm)
        third = await self.turn(chat='c', resume=None)
        await asyncio.gather(*self.pool.closing.values())
        self.assertTrue(second.raw.closed)
        self.assertFalse(first.raw.closed)
        self.assertFalse(third.raw.closed)
        self.assertEqual(len(self.pool.idle), 2)
        self.assertFalse((await self.turn(chat='b')).warm)

    async def test_delayed_events_from_other_turns_cannot_finish_the_next_answer(self):
        first = await self.turn(resume=None)
        queue = first.session.client.events
        for thread, turn in (('unrelated', 'turn'), ('thread', 'previous')):
            await queue.put({'method': 'turn/completed', 'params': {
                'threadId': thread, 'turn': {'id': turn, 'status': 'failed'},
            }})
            await queue.put({'method': 'item/agentMessage/delta', 'params': {
                'threadId': thread, 'turnId': turn, 'delta': 'discard this',
            }})
        second = await self.turn()
        self.assertTrue(second.warm)
        self.assertTrue(second.success)
        self.assertTrue(queue.empty())

    async def test_mismatched_resume_response_is_rejected_before_starting_a_turn(self):
        first = await self.turn(resume=None)
        async def wrong_thread(method, params):
            self.assertEqual(method, 'thread/resume')
            return {'thread': {'id': 'unrelated'}}
        first.session.client.request = wrong_thread
        lease = await self.resolve()
        try:
            await lease.start('codex', dict(model='gpt', cwd='/work', resume='thread',
                                            instructions=first.session.instructions))
            self.assertTrue(lease.warm)
            client = self.codex.CodexAppServer(lease)
            await client.start()
            with self.assertRaisesRegex(ValueError, '不一致'):
                await client.request('thread/resume', {'threadId': 'thread'})
        finally:
            await lease.close()
        self.assertFalse(self.pool.idle)
        self.assertFalse(self.pool.active)
        await asyncio.gather(*self.pool.closing.values())
        self.assertTrue(first.raw.closed)

    async def test_concurrent_turn_cannot_steal_an_active_client(self):
        t = await self.resolve()
        options = dict(cwd='/work', model='gpt', resume='thread')
        await t.start('codex', options)
        other = await self.resolve()
        with self.assertRaises(ValueError):
            await other.start('codex', options)
        await other.close()
        self.assertIn(t.scope, self.pool.active)
        self.assertFalse(t.raw.closed)
        await t.close()
        self.assertFalse(self.pool.active)

    async def test_foreign_terminal_credentials_and_other_providers_bypass_pool(self):
        for change in (dict(terminal='external'), dict(url='https://example.org'), dict(key='other')):
            raw = await self.resolve(**change)
            self.assertIsInstance(raw, Transport)
        first = await self.turn()
        t = await self.resolve()
        await t.start('claude-code', {})
        self.assertTrue(first.raw.closed)
        await t.close()
        self.assertTrue(t.raw.closed)
        self.assertFalse(self.pool.idle)


if __name__ == '__main__':
    unittest.main()
