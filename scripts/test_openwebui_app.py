"""Adapter tests, run with the Open WebUI venv's Python; no model is loaded."""
import asyncio
import base64
import hashlib
import hmac
import importlib.util
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import time
import types
import unittest
from contextlib import asynccontextmanager
from unittest.mock import AsyncMock, patch

os.environ['MWS_OPENWEBUI_BRIDGE_SECRET'] = 'adapter-test-secret'

async def fake_upstream(scope, receive, send):
    if scope['type'] != 'http':
        return
    if scope['path'].startswith('/api/'):
        form = json.loads((await receive())['body'])
        await module.response(send, 200, form)
    else:
        await send({'type': 'http.response.start', 'status': 200, 'headers': [(b'content-type', b'text/html'), (b'content-length', b'26')]})
        await send({'type': 'http.response.body', 'body': b'<html><head></head></html>'})

sys.modules['open_webui.main'] = types.SimpleNamespace(app=fake_upstream)
spec = importlib.util.spec_from_file_location('workstation_adapter', Path(__file__).with_name('openwebui_app.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

def ticket(expiry=None):
    payload = {'nonce': str(time.time_ns()), 'exp': expiry or time.time() + 60}
    encoded = base64.urlsafe_b64encode(json.dumps(payload).encode()).decode().rstrip('=')
    signature = base64.urlsafe_b64encode(hmac.new(module.SECRET.encode(), encoded.encode(), hashlib.sha256).digest()).decode().rstrip('=')
    return encoded + '.' + signature

class FakeClient:
    def __init__(self, **kwargs):pass
    async def __aenter__(self):return self
    async def __aexit__(self,*args):pass
    async def post(self, url, **kwargs):
        self.response = types.SimpleNamespace(is_success=True)
        self.response.json = lambda: {'sources': [{'articleId': 'a1', 'title': '原始文章', 'url': '/writing/articles/a1', 'content': '已检索的稳定资料'}]}
        return self.response

class AdapterTests(unittest.IsolatedAsyncioTestCase):
    async def test_text_search_skips_original_images(self):
        query = '从我的知识库中找一下我的工作总结'
        form = {'model': 'agent:workstation-local:codex:test', 'user_message': {'content': query}}
        post = AsyncMock(return_value=types.SimpleNamespace(is_success=True, json=lambda: {'sources': []}))
        with patch.object(module.httpx, 'AsyncClient', FakeClient), patch.object(FakeClient, 'post', post):
            messages = await self.call('/api/chat/completions', form, [(b'authorization', b'Bearer test')])
        self.assertEqual(post.await_args.kwargs['json'], {'query': query, 'listImages': False})
        rewritten = json.loads(messages[-1]['body'])
        self.assertFalse(any('本轮没有召回' in message['content'] for message in rewritten['messages']))

    def test_visual_intent_and_explicit_text_preference(self):
        for query in ['呈现一下系统架构图', 'UI 怎么设计', '这篇文章有哪些图片', 'show the screenshot', '解释第二张图', '看看附图']:
            self.assertTrue(module.needs_article_images(query, {}), query)
        self.assertTrue(module.needs_article_images('对比一下', {'files': [{'type': 'image'}]}))
        for query in ['帮我找会议纪要', '介绍一下 GitHub Actions 的 build', '只要文字，描述 UI 布局', '介绍界面，不要附图']:
            self.assertFalse(module.needs_article_images(query, {}), query)

    def test_tickets_expire_and_cannot_be_replayed(self):
        adapter=module.WorkstationApp(fake_upstream)
        valid=ticket()
        self.assertTrue(adapter.consume_ticket(valid))
        self.assertFalse(adapter.consume_ticket(valid))
        self.assertFalse(adapter.consume_ticket(ticket(time.time()-1)))
        self.assertFalse(adapter.consume_ticket(valid+'invalid'))
        self.assertFalse(adapter.consume_ticket(None))

    async def call(self,path,form=None,headers=None,adapter=None):
        messages=[]
        body=b'' if form is None else json.dumps(form).encode()
        async def receive():return {'type':'http.request','body':body,'more_body':False}
        async def send(message):messages.append(message)
        scope={'type':'http','asgi':{'spec_version':'2.4'},'method':'POST' if form is not None else 'GET','path':path,'headers':headers or []}
        await (adapter or module.WorkstationApp(fake_upstream))(scope,receive,send)
        return messages

    async def test_native_chat_receives_inline_sources_for_upstream_citations(self):
        form={'model':'test-model','messages':[{'role':'user','content':'问题'}],'files':[{'id':'user-upload'}],'stream':True}
        with patch.object(module.httpx,'AsyncClient',FakeClient):
            messages=await self.call('/api/chat/completions',form,[(b'authorization',b'Bearer test')])
        rewritten=json.loads(messages[-1]['body'])
        self.assertTrue(rewritten['stream'])
        self.assertIs(rewritten['params']['think'],False)
        self.assertEqual(rewritten['params']['function_calling'],'legacy')
        self.assertEqual(rewritten['files'][0]['id'],'user-upload')
        source=rewritten['files'][1]
        self.assertEqual(source['type'],'text')
        self.assertEqual(source['context'],'full')
        self.assertEqual(source['file']['data']['content'],'已检索的稳定资料')
        self.assertTrue(source['url'].endswith('/writing/articles/a1'))

    async def test_cli_agents_receive_native_instructions_without_fake_upload_ids(self):
        form={'model':'agent:workstation-local:claude-code:claude-opus-4-6','messages':[{'role':'system','content':'用户原有规则'},{'role':'user','content':'问题'}],'params':{'reasoning_effort':'high'},'files':[{'id':'real-upload','type':'file'}]}
        with patch.object(module.httpx,'AsyncClient',FakeClient):
            messages=await self.call('/api/chat/completions',form,[(b'authorization',b'Bearer test')])
        rewritten=json.loads(messages[-1]['body'])
        self.assertEqual(rewritten['files'],form['files'])
        self.assertEqual(rewritten['params'],form['params'])
        systems=[entry['content'] for entry in rewritten['messages'] if entry['role']=='system']
        self.assertTrue(any('已检索的稳定资料' in entry and '/writing/articles/a1' in entry for entry in systems))
        self.assertTrue(any('[完整文章标题](文章URL)' in entry and '句末或段末标点后附 [编号](文章URL)' in entry for entry in systems))
        self.assertTrue(any('知识库里最匹配的是[完整文章标题](文章URL)。' in entry for entry in systems))
        self.assertIn('用户原有规则',systems)

    async def test_saved_chats_retrieve_current_turn_separately_from_messages(self):
        for model in ('test-model', 'agent:workstation-local:codex:gpt-6.1-sol'):
            for field in ('user_message', 'parent_message'):
                with self.subTest(model=model, field=field):
                    form={'model':model,'messages':[{'role':'system','content':'保留规则'}, {'role':'user','content':'旧问题'}],field:{'role':'user','content':[{'type':'text','text':'介绍美团业务'},{'type':'image_url','image_url':{'url':'example'}}]}}
                    post=AsyncMock(return_value=types.SimpleNamespace(is_success=True,json=lambda:{'sources':[{'articleId':'a1','title':'美团资料','url':'/writing/articles/a1','content':'美团业务片段'}]}))
                    with patch.object(module.httpx,'AsyncClient',FakeClient), patch.object(FakeClient,'post',post):
                        messages=await self.call('/api/chat/completions',form,[(b'authorization',b'Bearer test')])
                    expected = {'query': '介绍美团业务', 'listImages': True}
                    if model.startswith('agent:'):
                        expected['attachImages'] = True
                    self.assertEqual(post.await_args.kwargs['json'], expected)
                    rewritten=json.loads(messages[-1]['body'])
                    self.assertEqual(rewritten[field],form[field])
                    self.assertIn('保留规则',[m['content'] for m in rewritten['messages'] if m['role']=='system'])
                    if model.startswith('agent:'):
                        self.assertTrue(any('美团业务片段' in m['content'] for m in rewritten['messages'] if m['role']=='system'))
                    else:
                        self.assertEqual(rewritten['files'][0]['file']['data']['content'],'美团业务片段')

    async def test_saved_chat_with_system_only_messages_still_retrieves(self):
        form={'model':'agent:workstation-local:codex:gpt-6.1-sol','messages':[{'role':'system','content':'规则'}],'user_message':{'content':'从知识库中检索一下，介绍一下美团的业务'}}
        with patch.object(module.httpx,'AsyncClient',FakeClient):
            messages=await self.call('/api/v1/chat/completions',form,[(b'authorization',b'Bearer test')])
        rewritten=json.loads(messages[-1]['body'])
        self.assertTrue(any('已检索的稳定资料' in m['content'] for m in rewritten['messages'] if m['role']=='system'))

    async def test_empty_and_failed_retrieval_are_explicit(self):
        form={'model':'agent:workstation-local:codex:gpt-6.1-sol','user_message':{'content':'美团'}}
        for success,expected in ((True,'没有命中可用资料'),(False,'检索失败')):
            with self.subTest(success=success):
                post=AsyncMock(return_value=types.SimpleNamespace(is_success=success,json=lambda:{'sources':[]}))
                with patch.object(module.httpx,'AsyncClient',FakeClient), patch.object(FakeClient,'post',post):
                    messages=await self.call('/api/chat/completions',form,[(b'authorization',b'Bearer test')])
                rewritten=json.loads(messages[-1]['body'])
                self.assertIn(expected,rewritten['messages'][0]['content'])
                self.assertIn('不要自行',rewritten['messages'][0]['content'])

    async def test_linked_article_body_reaches_chat_models_without_rewriting_the_saved_turn(self):
        url = module.WORKSTATION + '/writing/articles/a1'
        text = f'请阅读 [文章]({url}?ref=chat)，以及 /writing/articles/missing。'
        missing = ['missing']
        sources = [{'articleId': 'a1', 'title': '原始文章', 'url': '/writing/articles/a1', 'content': '正文标记：工作站直接读取'}]
        for model in ('test-model', 'agent:workstation-local:codex:gpt-6.1-sol'):
            with self.subTest(model=model):
                form = {'model': model, 'user_message': {'content': text}, 'files': [{'id': 'user-upload'}]}
                post = AsyncMock(return_value=types.SimpleNamespace(is_success=True, json=lambda: {'sources': sources, 'missingArticleIds': missing}))
                with patch.object(module.httpx, 'AsyncClient', FakeClient), patch.object(FakeClient, 'post', post):
                    messages = await self.call('/api/chat/completions', form, [(b'authorization', b'Bearer test')])
                self.assertEqual(post.await_args.kwargs['json']['articleIds'], ['a1', 'missing'])
                rewritten = json.loads(messages[-1]['body'])
                self.assertEqual(rewritten['user_message'], form['user_message'])
                self.assertEqual(rewritten['files'], form['files'])
                instructions = rewritten['messages'][0]['content']
                self.assertIn('无需打开这些本地 URL', instructions)
                context = json.loads(instructions.split('\n', 1)[1])
                self.assertEqual(context, {'articles': [{**sources[0], 'url': url}], 'missingArticleIds': missing})

    def test_article_ids_only_match_workstation_links(self):
        with patch.object(module, 'WORKSTATION', 'http://127.0.0.1:47821'):
            self.assertEqual(module.linked_article_ids(
                'https://example.org/writing/articles/outside，'
                'http://127.0.0.1:47822/writing/articles/other-port '
                'http://user@localhost:47821/writing/articles/credentials '
                'http://localhost:47821/writing/articles/one/#section '
                '/writing/articles/two，/writing/articles/one '
                '//example.org/writing/articles/other /writing/articles/c/nested'
            ), ['one', 'two'])

    async def test_picture_question_delivers_the_inventory_and_native_cli_image_parts(self):
        source = {'articleId': 'a1', 'title': 'Skill评测平台', 'url': '/writing/articles/a1', 'content': '正文'}
        article = {'title': source['title'], 'url': source['url'], 'images': [{'alt': '首页', 'asset': 'one'}, {}]}
        png = 'data:image/png;base64,cG5n'
        models = [('agent:workstation-local:codex:gpt-6.1-sol', True), ('test-model', False)]
        for model, vision in models:
            with self.subTest(model=model):
                turn = {'content': 'Skill评测平台\n这篇文章有哪些图片呢？'}
                form = {'model': model, 'user_message': turn}
                result = {'sources': [source], 'imageArticles': [article], 'imageAssets': {'one': png} if vision else {}}
                post = AsyncMock(return_value=types.SimpleNamespace(is_success=True, json=lambda: result))
                with patch.object(module.httpx, 'AsyncClient', FakeClient), patch.object(FakeClient, 'post', post):
                    messages = await self.call('/api/chat/completions', form, [(b'authorization', b'Bearer test')])
                request = post.await_args.kwargs['json']
                self.assertTrue(request['listImages'])
                self.assertEqual(request.get('attachImages', False), vision)
                rewritten = json.loads(messages[-1]['body'])
                self.assertEqual(rewritten['user_message'], turn)
                image_message = rewritten['messages'][-1]
                if vision:
                    text_part, image_part = image_message['content']
                    self.assertEqual(image_part, {'type': 'image_url', 'image_url': {'url': png}})
                    text = text_part['text']
                else:
                    text = image_message['content']
                manifest = json.loads(text.split('\n', 1)[1])
                self.assertEqual(manifest[0]['images'], [{'alt': '首页', **({'attachment': 1} if vision else {})}, {}])

    async def test_design_question_without_image_keywords_uses_recall_and_disables_generation(self):
        query = 'Skill评测的UI要怎么设计？'
        form = {
            'model': 'agent:workstation-local:codex:gpt-6.1-sol',
            'user_message': {'content': query},
            'features': {'image_generation': True, 'web_search': True},
        }
        response = types.SimpleNamespace(is_success=True, json=lambda: {'sources': [], 'imageArticles': []})
        post = AsyncMock(return_value=response)
        with patch.object(module.httpx, 'AsyncClient', FakeClient), patch.object(FakeClient, 'post', post):
            messages = await self.call('/api/chat/completions', form, [(b'authorization', b'Bearer test')])
        self.assertEqual(post.await_args.kwargs['json'], {'query': query, 'listImages': True, 'attachImages': True})
        rewritten = json.loads(messages[-1]['body'])
        self.assertEqual(rewritten['features'], {'image_generation': False, 'web_search': True})
        self.assertTrue(any('严禁调用 imagegen' in m['content'] for m in rewritten['messages']))
        self.assertIn('没有召回匹配的知识库原图', rewritten['messages'][-1]['content'])

    async def test_recalled_originals_are_published_for_the_accepted_reply(self):
        asset = 'a' * 32 + '.png'
        sources = [{'articleId': 'a1', 'title': 'Skill评测平台', 'url': '/writing/articles/a1', 'content': '正文'}]
        articles = [{'title': sources[0]['title'], 'url': sources[0]['url'], 'images': [{'asset': asset}, {'asset': asset}, {}]}]
        retrieval = types.SimpleNamespace(is_success=True, json=lambda: {'sources': sources, 'imageArticles': articles})
        form = {'model': 'test-model', 'id': 'reply', 'session_id': 'session',
                'user_message': {'id': 'question', 'content': '怎么呈现 Skill 新旧两个版本的对照结果？'}}
        outcome = {'status': True, 'chat_id': 'chat'}
        file = {'type': 'image', 'url': '/workstation/article-assets/' + asset, 'name': '《Skill评测平台》图 1'}

        for status in (200, 403):
            with self.subTest(status=status):
                async def complete(scope, receive, send):
                    await receive()
                    await module.response(send, status, outcome)

                published = AsyncMock()
                with patch.object(module.httpx, 'AsyncClient', FakeClient), patch.object(FakeClient, 'post', AsyncMock(return_value=retrieval)), patch.object(module, 'publish_article_image_files', published):
                    messages = await self.call('/api/chat/completions', form, [(b'authorization', b'Bearer test')], module.WorkstationApp(complete))
                self.assertEqual(json.loads(messages[-1]['body']), outcome)
                if status == 200:
                    published.assert_awaited_once()
                    sent_form, token, returned, files = published.await_args.args
                    self.assertEqual((sent_form['id'], token, returned, files), ('reply', 'test', outcome, [file]))
                else:
                    published.assert_not_awaited()

    async def test_recalled_originals_merge_with_existing_reply_files(self):
        preview = {'type': 'image', 'url': '/workstation/article-assets/' + 'a'*32 + '.png'}
        existing = {'type': 'file', 'url': '/api/v1/files/original/content'}
        reply = {'role': 'assistant', 'parentId': 'question', 'files': [existing]}
        emitted = AsyncMock()

        @asynccontextmanager
        async def edit(chat_id, message_id):
            self.assertEqual((chat_id, message_id), ('chat', 'reply'))
            yield reply

        chats = types.SimpleNamespace(get_chat_by_id_and_user_id=AsyncMock(return_value=True), edit_message_output=edit)
        imports = {
            'open_webui.models.chats': types.SimpleNamespace(Chats=chats),
            'open_webui.socket.main': types.SimpleNamespace(get_event_emitter=AsyncMock(return_value=emitted)),
            'open_webui.utils.auth': types.SimpleNamespace(get_verified_user_by_token=AsyncMock(return_value=types.SimpleNamespace(id='user'))),
            'open_webui.utils.chat_id': types.SimpleNamespace(is_saved_chat_id=lambda _: True, is_temporary_chat_id=lambda _: False),
        }
        form = {'id': 'reply', 'session_id': 'session', 'user_message': {'id': 'question'}}
        with patch.dict(sys.modules, imports), patch.object(module, 'upstream', types.SimpleNamespace(state=types.SimpleNamespace(redis=None))):
            await module.publish_article_image_files(form, 'token', {'status': True, 'chat_id': 'chat'}, [preview])
            await module.publish_article_image_files(form, 'token', {'status': True, 'chat_id': 'chat'}, [preview])
        self.assertEqual(reply['files'], [existing, preview])
        emitted.assert_awaited_with({'type': 'chat:message:files', 'data': {'files': [existing, preview]}})

    async def test_native_image_preview_serves_the_original_local_file(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'assets').mkdir()
            name = 'a'*32 + '.png'
            png = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=')
            (root / 'assets' / name).write_bytes(png)
            with patch.dict(os.environ, {'MWS_OPENWEBUI_STATE': str(root / 'openwebui-connection.json')}):
                messages = await self.call('/workstation/article-assets/' + name)
                rejected = await self.call('/workstation/article-assets/../openwebui-connection.json')
            self.assertEqual(messages[0]['status'], 200)
            self.assertEqual(dict(messages[0]['headers'])[b'content-type'], b'image/png')
            self.assertEqual(messages[-1]['body'], png)
            self.assertEqual(rejected[0]['status'], 404)

    def test_managed_terminal_connection_preserves_user_connections(self):
        from openwebui_terminal import managed_connection, merge_connections
        local=managed_connection('private-secret')
        self.assertEqual(local['url'],'http://127.0.0.1:47832')
        self.assertEqual(len(local['key']),64)
        self.assertNotIn('private-secret',local['key'])
        custom={'id':'custom','url':'http://127.0.0.1:9999'}
        self.assertEqual(merge_connections([custom],local),[custom,local])
        disabled={**local,'enabled':False}
        self.assertEqual(merge_connections([disabled,custom],local),[disabled,custom])

    async def test_bootstrap_rejects_cross_origin_and_invalid_ticket(self):
        messages=await self.call('/workstation/session',{'ticket':ticket()},[(b'host',b'127.0.0.1:47831'),(b'origin',b'https://example.com')])
        self.assertEqual(messages[0]['status'],403)
        messages=await self.call('/workstation/session',{'ticket':'invalid'})
        self.assertEqual(messages[0]['status'],403)

    async def test_terminal_shutdown_is_not_public(self):
        messages=await self.call('/workstation/terminal/stop',{})
        self.assertEqual(messages[0]['status'],403)
        messages=await self.call('/workstation/terminal/stop',{},[(b'x-workstation-bridge',module.SECRET.encode())])
        self.assertEqual(messages[0]['status'],200)

    async def test_terminal_attachment_links_redirect_to_synced_article(self):
        adapter = module.WorkstationApp(fake_upstream)
        data_dir = TemporaryDirectory()
        self.addCleanup(data_dir.cleanup)
        state_file = Path(data_dir.name) / 'openwebui-connection.json'
        adapter.terminal = module.LocalTerminal(module.SECRET, state_file)
        workspace = adapter.terminal.workspace
        file_id = '12345678-1234-4123-8123-123456789abc'
        state_file.write_text(json.dumps({'documents': {
            'different-article': {'fileId': 'other-file', 'filename': '同名.md'},
            'copy-article': {'fileId': file_id, 'filename': '同名.md', 'sourceId': 'original-article'},
            'original-article': {'fileId': file_id, 'filename': '同名.md'},
        }}), encoding='utf-8')
        for suffix in ('.md', '.pdf', ''):
            with self.subTest(suffix=suffix):
                messages = await self.call(f'{workspace}/{file_id}{suffix}', adapter=adapter)
                self.assertEqual(messages[0]['status'], 307)
                self.assertEqual(dict(messages[0]['headers'])[b'location'],
                                 f'{module.WORKSTATION.rstrip("/")}/writing/articles/original-article'.encode())

        unlinked = await self.call(f'{workspace}/aa345678-1234-4123-8123-123456789abc.md', adapter=adapter)
        self.assertEqual(unlinked[0]['status'], 404)
        self.assertNotIn(b'location', dict(unlinked[0]['headers']))

        state_file.write_text(json.dumps({'documents': {
            'copy-article': {'fileId': file_id, 'sourceId': 'original-article'},
        }}), encoding='utf-8')
        fallback = await self.call(f'{workspace}/{file_id}.md', adapter=adapter)
        self.assertEqual(dict(fallback[0]['headers'])[b'location'],
                         f'{module.WORKSTATION.rstrip("/")}/writing/articles/copy-article'.encode())

        state_file.unlink()
        unavailable = await self.call(f'{workspace}/{file_id}.md', adapter=adapter)
        self.assertEqual(unavailable[0]['status'], 503)

        for path in (f'{workspace}/notes.md', f'{workspace}/nested/{file_id}.md', f'/other/{file_id}.md'):
            with self.subTest(path=path):
                messages = await self.call(path, adapter=adapter)
                self.assertEqual(messages[0]['status'], 200)
                self.assertNotIn(b'location', dict(messages[0]['headers']))

    async def test_original_html_receives_theme_and_citation_assets(self):
        messages=await self.call('/')
        self.assertIn(b'<script src="/workstation/bridge.js"></script>',messages[-1]['body'])
        self.assertIn(b'<head>' + module.THEME_BOOTSTRAP.encode(), messages[-1]['body'])
        self.assertIn(b'href="/workstation/citations.css"',messages[-1]['body'])
        self.assertIn(b'src="/workstation/citations.js"',messages[-1]['body'])
        self.assertLess(module.SESSION_HTML.index(module.THEME_BOOTSTRAP), module.SESSION_HTML.index('</head>'))
        self.assertEqual(int(dict(messages[0]['headers'])[b'content-length']),len(messages[-1]['body']))

    async def test_citation_assets_use_shared_styles_without_global_control_overrides(self):
        script=await self.call('/workstation/citations.js')
        self.assertNotIn(b'__MWS_WORKSTATION_ORIGIN__',script[-1]['body'])
        styles=await self.call('/workstation/citations.css')
        self.assertIn(b'.mws-kb-article',styles[-1]['body'])
        self.assertIn(b'.mws-kb-reference',styles[-1]['body'])
        self.assertNotIn(b'fieldset',styles[-1]['body'])

    async def test_cached_upstream_html_is_revalidated_with_current_bridges(self):
        seen={}
        async def cached_upstream(scope,receive,send):
            seen.update(dict(scope['headers']))
            await send({'type':'http.response.start','status':200,'headers':[(b'content-type',b'text/html'),(b'etag',b'old-bundle'),(b'last-modified',b'yesterday'),(b'cache-control',b'public, max-age=3600')]})
            await send({'type':'http.response.body','body':b'<html><head></head><body>chat</body></html>'})
        messages=[]
        async def receive():return {'type':'http.request','body':b'','more_body':False}
        async def send(message):messages.append(message)
        scope={'type':'http','method':'GET','path':'/c/saved-chat','headers':[(b'if-none-match',b'old-bundle'),(b'if-modified-since',b'yesterday'),(b'accept-encoding',b'gzip')]}
        await module.WorkstationApp(cached_upstream)(scope,receive,send)
        self.assertNotIn(b'if-none-match',seen)
        self.assertNotIn(b'if-modified-since',seen)
        headers=dict(messages[0]['headers'])
        self.assertEqual(headers[b'cache-control'],b'no-store')
        self.assertNotIn(b'etag',headers)
        self.assertNotIn(b'last-modified',headers)
        self.assertIn(b'/workstation/citations.js',messages[-1]['body'])
        self.assertIn('/workstation/citations.js',module.BRIDGE_JS)

if __name__=='__main__':unittest.main()
