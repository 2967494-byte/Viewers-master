import tempfile
import unittest
from pathlib import Path
from retainedAssets import retain_assets


class RetainedAssetsTest(unittest.TestCase):
    def test_old_runtime_and_new_entry(self):
        workspace = Path(__file__).resolve().parents[2] / 'tmp'
        workspace.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=workspace) as directory:
            root = Path(directory).resolve()
            assert root.is_relative_to(workspace.resolve())
            old, new = root / 'old/public', root / 'new/public'
            old.mkdir(parents=True)
            new.mkdir(parents=True)
            files = {
                '2746.bundle.10f951808a17a2368567.js': b'old lazy module',
                '2746.bundle.10f951808a17a2368567.js.gz': b'compressed old module',
                'same.1234567890abcdef.js': b'old',
                'nested/font.1234567890abcdef.woff2': b'font',
                'index.html': b'old entry',
                'cpu-worker.js': b'old worker',
                'app-config.js': b'old settings',
                'patient.1234567890abcdef.dcm': b'excluded',
            }
            for name, value in files.items():
                file = old / name
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_bytes(value)
            (new / 'index.html').write_bytes(b'new entry')
            (new / 'cpu-worker.js').write_bytes(b'new worker')
            (new / 'same.1234567890abcdef.js').write_bytes(b'new')
            carried = retain_assets(old, new, root)
            self.assertEqual(len(carried), 3)
            self.assertEqual((new / '2746.bundle.10f951808a17a2368567.js').read_bytes(), b'old lazy module')
            self.assertEqual((new / 'index.html').read_bytes(), b'new entry')
            self.assertEqual((new / 'cpu-worker.js').read_bytes(), b'new worker')
            self.assertEqual((new / 'same.1234567890abcdef.js').read_bytes(), b'new')
            self.assertFalse((new / 'app-config.js').exists())
            self.assertFalse((new / 'patient.1234567890abcdef.dcm').exists())
            self.assertEqual(retain_assets(old, new, root), [])
            with self.assertRaises(ValueError):
                retain_assets(old, new, root / 'old')


if __name__ == '__main__':
    unittest.main()
