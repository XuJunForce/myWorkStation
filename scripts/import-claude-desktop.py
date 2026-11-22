#!/usr/bin/env python3
"""Reuse the active Claude Desktop third-party provider in native Claude CLI.

Run with the Open WebUI virtualenv Python. Keychain output, API keys and request
headers are never printed. The desktop profile is read-only; CLI settings are
backed up privately and replaced atomically only after a successful API probe.
"""
import base64
import datetime
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request


def desktop_profile(home):
    root = home / 'Library/Application Support/Claude-3p/configLibrary'
    meta = json.loads((root/'_meta.json').read_text())
    profile_id = meta['appliedId']
    if Path(profile_id).name != profile_id:
        raise ValueError('无效的桌面端配置标识')
    return json.loads((root/(profile_id+'.json')).read_text())


def decrypt_key(value, password):
    if value.startswith('sk-'):
        return value
    data = base64.b64decode(value.rsplit(':', 1)[-1], validate=True)
    if not data.startswith(b'v10'):
        raise ValueError('不支持的桌面端密钥加密格式')
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
    from cryptography.hazmat.primitives import padding
    encryption_key = hashlib.pbkdf2_hmac('sha1', password, b'saltysalt', 1003, dklen=16)
    decryptor = Cipher(algorithms.AES(encryption_key), modes.CBC(b' '*16)).decryptor()
    padded = decryptor.update(data[3:]) + decryptor.finalize()
    unpadder = padding.PKCS7(128).unpadder()
    plain = (unpadder.update(padded) + unpadder.finalize()).decode('utf-8')
    if value.startswith('__sealed__:v1:'):
        prefix='anthropic.claude.crossProfileSecret.v1:'
        if not plain.startswith(prefix):
            raise ValueError('桌面端密钥用途标记不匹配')
        envelope=json.loads(plain[len(prefix):]).get('configLibrary', {})
        if envelope.get('key')!='inferenceGatewayApiKey' or not isinstance(envelope.get('value'),str):
            raise ValueError('桌面端密钥用途不匹配')
        plain=envelope['value']
    if not 16 <= len(plain) <= 2048 or any(ord(char)<32 for char in plain):
        raise ValueError('桌面端密钥解密校验失败')
    return plain


def verify(profile, key):
    base = profile['inferenceGatewayBaseUrl'].rstrip('/')
    url = urllib.parse.urlparse(base)
    if url.scheme != 'https' or url.username or url.password:
        raise ValueError('桌面端 API 地址不符合预期，未修改 CLI 配置')
    body = {'model':'claude-sonnet-4-6','max_tokens':32,'messages':[{'role':'user','content':'连接验证：只回复 OK。'}]}
    request = urllib.request.Request(base+'/v1/messages',data=json.dumps(body).encode(),headers={'Content-Type':'application/json','anthropic-version':'2023-06-01','x-api-key':key})
    with urllib.request.urlopen(request,timeout=45) as response:
        data = json.load(response)
    if not data.get('content'):
        raise ValueError('API 未返回有效内容，未修改 CLI 配置')


def save(home, profile, key):
    path=home/'.claude/settings.json'
    current=json.loads(path.read_text()) if path.exists() else {}
    backup=path.with_name('settings.before-desktop-provider-'+datetime.datetime.now().strftime('%Y%m%d-%H%M%S-%f')+'.json')
    if path.exists():
        shutil.copy2(path,backup)
        backup.chmod(0o600)
    current.setdefault('env',{}).update({'ANTHROPIC_BASE_URL':profile['inferenceGatewayBaseUrl'],'ANTHROPIC_API_KEY':key,'ANTHROPIC_AUTH_TOKEN':'','ANTHROPIC_MODEL':'claude-opus-4-6','ANTHROPIC_DEFAULT_OPUS_MODEL':'claude-opus-4-6','ANTHROPIC_DEFAULT_SONNET_MODEL':'claude-sonnet-4-6','ANTHROPIC_DEFAULT_HAIKU_MODEL':'claude-sonnet-4-6','CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC':'1'})
    path.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    fd,temp=tempfile.mkstemp(prefix='.desktop-provider-',dir=path.parent)
    try:
        with os.fdopen(fd,'w') as stream:
            json.dump(current,stream,ensure_ascii=False,indent=2)
            stream.write('\n');stream.flush();os.fsync(stream.fileno())
        os.chmod(temp,0o600)
        os.replace(temp,path)
    finally:
        if os.path.exists(temp):os.unlink(temp)
    return path,backup


def main():
    home=Path.home()
    try:
        profile=desktop_profile(home)
        value=profile['inferenceGatewayApiKey']
        if value.startswith('sk-'):
            key=value
        else:
            print('等待 macOS 钥匙串授权：Claude Safe Storage…',flush=True)
            result=subprocess.run(['security','find-generic-password','-s','Claude Safe Storage','-w'],capture_output=True,timeout=180)
            if result.returncode!=0:
                raise ValueError('钥匙串未授权，CLI 配置未修改')
            key=decrypt_key(value,result.stdout.rstrip(b'\r\n'))
        print('已在本机解密，正在验证原提供方连接…',flush=True)
        verify(profile,key)
        path,backup=save(home,profile,key)
        print('Claude CLI 提供方配置已更新：'+str(path))
        print('原配置备份：'+str(backup))
    except urllib.error.HTTPError as error:
        print('API 验证返回 HTTP '+str(error.code)+'，CLI 配置未修改。',file=sys.stderr);return 1
    except (ValueError,KeyError,OSError,subprocess.TimeoutExpired) as error:
        # Provider responses and Keychain stderr can contain secrets; never dump them.
        print('迁移未完成（'+type(error).__name__+'），CLI 配置未修改。',file=sys.stderr);return 1
    return 0

if __name__=='__main__':sys.exit(main())
