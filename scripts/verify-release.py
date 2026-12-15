"""Check the actual archive before creating the release tag."""
import json
from pathlib import Path
from zipfile import ZipFile

root = Path(__file__).resolve().parent.parent
archives = list(root.glob('komari-theme-blackice-build-*.zip'))
if len(archives) != 1:
    raise SystemExit('Expected one release ZIP in a clean build directory')

with ZipFile(archives[0]) as archive:
    names = set(archive.namelist())
    if archive.testzip() or len(names) != len(archive.infolist()):
        raise SystemExit('Archive is damaged or has duplicate entries')
    required = {
        'komari-theme.json', 'preview.png', 'dist/index.html', 'dist/sw.js',
        'dist/licenses/LICENSE.txt', 'dist/licenses/THIRD-PARTY-NOTICES.txt',
        'dist/licenses/Pickr-LICENSE.txt',
    }
    if required - names:
        raise SystemExit(f'Missing files: {sorted(required - names)}')
    for name in names:
        if name.startswith('dist/admin/') or name.endswith(('.map', '.env', '.sh', '.bak')):
            raise SystemExit(f'Unexpected file: {name}')
    for suffix in ['/NOTICE', '/LICENSE', '/licenses/LICENSE-d3']:
        if not any(n.startswith('dist/licenses/echarts@') and n.endswith(suffix) for n in names):
            raise SystemExit(f'Missing ECharts notice: {suffix}')
    if archive.read('dist/licenses/LICENSE.txt') != (root / 'LICENSE').read_bytes():
        raise SystemExit('Project license mismatch')
    meta = json.loads(archive.read('komari-theme.json'))
    if meta['short'] != 'BlackIce' or meta['version'] != json.loads((root / 'package.json').read_bytes())['version']:
        raise SystemExit('Theme metadata mismatch')
    if meta['configuration']['data'] != (root / 'admin/config-raw.html').read_text(encoding='utf-8'):
        raise SystemExit('Stale theme panel')
    print(f"Verified {archives[0].name}, BlackIce {meta['version']}")
