"""No Keychain or network access: verify sealed-profile parsing and safe merging."""
import base64
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from cryptography.hazmat.primitives import padding

spec=importlib.util.spec_from_file_location('desktop_import',Path(__file__).with_name('import-claude-desktop.py'))
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)

def sealed(purpose='inferenceGatewayApiKey'):
    plain='anthropic.claude.crossProfileSecret.v1:'+json.dumps({'configLibrary':{'key':purpose,'value':'sk-local-fixture-only'}})
    key=hashlib.pbkdf2_hmac('sha1',b'test-keychain-password',b'saltysalt',1003,dklen=16)
    pad=padding.PKCS7(128).padder();padded=pad.update(plain.encode())+pad.finalize()
    encryptor=Cipher(algorithms.AES(key),modes.CBC(b' '*16)).encryptor()
    encrypted=encryptor.update(padded)+encryptor.finalize()
    return '__sealed__:v1:'+base64.b64encode(b'v10'+encrypted).decode()

class ImportTests(unittest.TestCase):
    def test_bound_sealed_key_is_unwrapped(self):
        self.assertEqual(module.decrypt_key(sealed(),b'test-keychain-password'),'sk-local-fixture-only')
    def test_other_store_secret_and_wrong_key_are_rejected(self):
        with self.assertRaises(ValueError):module.decrypt_key(sealed('unrelatedPurpose'),b'test-keychain-password')
        with self.assertRaises(ValueError):module.decrypt_key(sealed(),b'wrong-password')
    def test_configuration_merge_and_private_backup(self):
        with tempfile.TemporaryDirectory() as directory:
            home=Path(directory);folder=home/'.claude';folder.mkdir()
            path=folder/'settings.json';original={'permissions':{'deny':['Bash(rm:*)']},'env':{'USER_CUSTOM_SETTING':'keep'}}
            path.write_text(json.dumps(original))
            _,backup=module.save(home,{'inferenceGatewayBaseUrl':'https://example.invalid/anthropic'},'sk-local-fixture-only')
            saved=json.loads(path.read_text())
            self.assertEqual(saved['permissions'],original['permissions'])
            self.assertEqual(saved['env']['USER_CUSTOM_SETTING'],'keep')
            self.assertEqual(saved['env']['ANTHROPIC_API_KEY'],'sk-local-fixture-only')
            self.assertEqual(json.loads(backup.read_text()),original)
            self.assertEqual(path.stat().st_mode&0o777,0o600)
            self.assertEqual(backup.stat().st_mode&0o777,0o600)

if __name__=='__main__':unittest.main()
