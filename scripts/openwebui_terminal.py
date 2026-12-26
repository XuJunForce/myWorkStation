"""Lifecycle for the workstation's loopback-only Open Terminal instance."""
import asyncio
import hashlib
import contextlib
import logging
import os
from pathlib import Path
import signal

import httpx

log = logging.getLogger(__name__)
CONNECTION_ID = 'workstation-local'


def managed_connection(secret, url='http://127.0.0.1:47832'):
    return {'id': CONNECTION_ID, 'name': '本机 CLI · Codex / Claude Code', 'enabled': True,
            'url': url, 'path': '/openapi.json', 'auth_type': 'bearer',
            'key': hashlib.sha256((secret + '/open-terminal').encode()).hexdigest()}


def merge_connections(existing, managed):
    """A user's edits, disabled connection and extra connections remain authoritative."""
    result = list(existing or [])
    if not any(entry.get('id') == CONNECTION_ID for entry in result):
        result.append(managed)
    return result


class LocalTerminal:
    def __init__(self, secret, state_file):
        self.connection = managed_connection(secret)
        self.state_file = Path(state_file)
        self.root = self.state_file.parent / 'open-terminal'
        self.workspace = self.root / 'workspace'
        default_repo = Path(__file__).resolve().parents[1] / '.tools' / 'services' / 'open-terminal'
        repo = Path(os.environ.get('MWS_OPEN_TERMINAL_REPO', str(default_repo)))
        self.executable = repo / '.venv/bin/open-terminal'
        self.process = None
        self.log_file = None

    async def healthy(self):
        try:
            async with httpx.AsyncClient(timeout=2, trust_env=False) as client:
                result = await client.get(self.connection['url'] + '/api/config', headers={'Authorization': 'Bearer ' + self.connection['key']})
            return result.is_success
        except httpx.HTTPError:
            return False

    async def start(self):
        if not await self.healthy():
            if not self.executable.is_file():
                log.warning('Open Terminal is not installed; run scripts/setup-openwebui.sh')
                return False
            workspace = self.workspace
            workspace.mkdir(parents=True, mode=0o700, exist_ok=True)
            env = dict(os.environ)
            # Credentials for provider CLIs stay in their own native configuration.
            # Do not pass the WebUI admin/session/bridge credentials into terminal tools.
            for key in list(env):
                if key.startswith(('WEBUI_', 'MWS_OPENWEBUI_')):
                    env.pop(key, None)
            env.pop('OPEN_TERMINAL_API_KEY_FILE', None)
            env.update(OPEN_TERMINAL_API_KEY=self.connection['key'],
                       OPEN_TERMINAL_ENABLE_BROWSER='false', OPEN_TERMINAL_ENABLE_DESKTOP='false',
                       OPEN_TERMINAL_START_DIR=str(workspace), OPEN_TERMINAL_FILE_BROWSER_ROOT=str(workspace),
                       OPEN_TERMINAL_LOG_DIR=str(self.root / 'logs'))
            env['PATH'] = os.pathsep.join([str(Path.home()/'.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', env.get('PATH', '')])
            env['MWS_KNOWLEDGE_CODEX_BINARY'] = env.get('OPEN_TERMINAL_CODEX_COMMAND') or 'codex'
            env['OPEN_TERMINAL_CODEX_COMMAND'] = str(Path(__file__).resolve().with_name('knowledge-codex.sh'))
            fd = os.open(self.root/'server.log', os.O_CREAT|os.O_WRONLY|os.O_APPEND, 0o600)
            self.log_file = os.fdopen(fd, 'ab', buffering=0)
            try:
                self.process = await asyncio.create_subprocess_exec(str(self.executable), 'run', '--isolated', '--host', '127.0.0.1', '--port', '47832', '--cwd', str(workspace), '--cors-allowed-origins', 'http://127.0.0.1:47831,http://localhost:47831', env=env, stdout=self.log_file, stderr=self.log_file)
                for _ in range(60):
                    if await self.healthy():
                        break
                    if self.process.returncode is not None:
                        raise RuntimeError('Open Terminal exited; inspect open-terminal/server.log')
                    await asyncio.sleep(.5)
                else:
                    raise RuntimeError('Open Terminal startup timed out')
            except (OSError, RuntimeError):
                await self.stop()
                log.exception('Local CLI service is unavailable')
                return False
        # Seed only our connection. API settings and user-added terminals persist
        # in the upstream database and are never overwritten at startup.
        from open_webui.models.config import Config
        existing = await Config.get('terminal_server.connections', [])
        merged = merge_connections(existing, self.connection)
        if merged != existing:
            await Config.upsert({'terminal_server.connections': merged})
        log.info('Local CLI connection is ready')
        return True

    async def stop(self):
        process, self.process = self.process, None
        log_file, self.log_file = self.log_file, None
        if process and process.returncode is None:
            with contextlib.suppress(ProcessLookupError):
                process.send_signal(signal.SIGINT)
            try:
                await asyncio.wait_for(process.wait(), timeout=5)
            except asyncio.TimeoutError:
                with contextlib.suppress(ProcessLookupError):
                    process.kill()
                await process.wait()
        if log_file:
            log_file.close()
