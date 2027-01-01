"""最小负例；不用 SDK、原始归档或设备，也不修改现有产物。"""
import io
import json
import tarfile
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path
from image import derive, excluded, inspect, MOBILE, PROFILE, blank, guest_files
import smoke
from verify import check_runs


class Rules(unittest.TestCase):
    def test_plugin_lab_is_opt_in(self):
        self.assertEqual(set(guest_files(False)), {'service.cjs', 'user.sh', 'init.sh'})
        with patch.object(smoke, 'PLUGIN_LAB', False):
            with self.assertRaises(ValueError):
                smoke.command(Path('scratch.qcow2'), True)

    def test_no_network_or_extra_check_on_normal_boot(self):
        with patch.object(smoke, 'PLUGIN_LAB', True):
            lab = smoke.command(Path('scratch.qcow2'), True)
            regular = smoke.command(Path('chat.qcow2'), False)
        self.assertEqual(lab[lab.index('-nic') + 1], 'none')
        self.assertNotIn('-netdev', lab)
        self.assertFalse(any('hostfwd' in str(arg) for arg in lab))
        self.assertIn('coexist.pluginlab=1', lab[lab.index('-append') + 1])
        self.assertNotIn('coexist.pluginlab', regular[regular.index('-append') + 1])
        self.assertIn('user,id=net,restrict=on,hostfwd=tcp:127.0.0.1:3189-:3189', regular)

    def test_isolation(self):
        for name in ['usr/local/bin/dsh-device', 'usr/local/lib/dsh-mobile-auth.cjs',
                     'opt/dsh/plugins/dsh-mobile-shizuku/lib/index.js',
                     'opt/dsh/node_modules/.pnpm/dshmarket@1.2.3/node_modules/dshmarket/a',
                     'root/.dsh/profiles/node_modules/dshmarket']:
            self.assertTrue(excluded(name))
        for name in ['usr/local/bin/dsh', 'opt/dsh/node_modules/@deepseek-ai/dsh-bash-local',
                     'opt/dsh/node_modules/dshmarket-example', 'opt/node/bin/node']:
            self.assertFalse(excluded(name))

    def test_only_known_manifest(self):
        data = json.dumps({'dependencies': dict.fromkeys([*MOBILE, 'kept'], '1.0.0')}).encode()
        self.assertEqual(json.loads(derive('opt/dsh/package.json', data))['dependencies'], {'kept': '1.0.0'})
        self.assertEqual(derive('opt/dsh/plugins/other/package.json', data), data)
        self.assertEqual(json.loads(derive(PROFILE + 'package.json', data))['dsh']['profile']['bundles'],
                         ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'])
        with self.assertRaises(KeyError):
            derive('opt/dsh/package.json', b'{"dependencies":{}}')

    def test_unsafe_names_and_duplicates(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / 'sample.tar'
            for names in [['/opt/dsh/evil'], ['a/../b'], ['opt/node/test'] * 2]:
                with tarfile.open(file, 'w') as out:
                    for name in names:
                        entry = tarfile.TarInfo(name)
                        entry.size = 1
                        out.addfile(entry, io.BytesIO(b'x'))
                with self.assertRaises(ValueError):
                    inspect(file)
            with self.assertRaises(ValueError):
                blank(file, 1)

    def test_inactive_disk_must_not_change(self):
        with tempfile.TemporaryDirectory() as tmp:
            # 当前是新盘，回退旧盘时偷偷改写了新盘。复核必须在第一场立即拒绝。
            data = {'before': {'images': {'a': '1', 'b': '2'}, 'active': 'b'},
                    'after': {'images': {'a': '3', 'b': '4'}, 'active': 'a'}, 'events': {}}
            (Path(tmp) / 'back.json').write_text(json.dumps(data), encoding='utf8')
            with self.assertRaisesRegex(ValueError, '非活动分支'):
                check_runs(Path(tmp), {'system': 'b'}, '')


if __name__ == '__main__':
    unittest.main()
