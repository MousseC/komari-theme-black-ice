#!/usr/bin/env python3
"""
Generate BlackIce theme raw config panel and inject into komari-theme.json.

Process:
1. Read admin/config-schema.json (single schema source: groups + toggle nesting + all setting definitions).
2. Inject schema, pickr source code (admin/vendor/), card labels (admin/card-labels.json)
   into admin/config-raw.template.html placeholders, generating admin/config-raw.html (self-contained panel).
3. Rewrite komari-theme.json configuration: type = "raw", data = panel HTML string.

Note: The main controller (komari) does not merge default values in raw mode (read what is stored).
The theme frontend store / overlay layer has default fallback for empty values, so defaults in schema
are only used for panel display placeholders, not for controller-side merging.

Usage: python3 scripts/build-manifest.py (execute from project root)
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCHEMA_PATH = ROOT / 'admin' / 'config-schema.json'
TEMPLATE_PATH = ROOT / 'admin' / 'config-raw.template.html'
LABELS_PATH = ROOT / 'admin' / 'card-labels.json'
PICKR_JS_PATH = ROOT / 'admin' / 'vendor' / 'pickr.min.js'
PICKR_CSS_PATH = ROOT / 'admin' / 'vendor' / 'pickr-monolith.min.css'
OUTPUT_HTML = ROOT / 'admin' / 'config-raw.html'
MANIFEST_PATH = ROOT / 'komari-theme.json'

PLACEHOLDERS = {
    '__SCHEMA_JSON__': (SCHEMA_PATH, 'compact'),
    '__CARD_LABELS_JSON__': (LABELS_PATH, 'compact'),
    '__PICKR_JS__': (PICKR_JS_PATH, 'raw'),
    '__PICKR_CSS__': (PICKR_CSS_PATH, 'raw'),
}


def main() -> int:
    template = TEMPLATE_PATH.read_text(encoding='utf-8')

    parts = {}
    for ph, (path, mode) in PLACEHOLDERS.items():
        if ph not in template:
            print('ERROR: Template missing placeholder %s' % ph, file=sys.stderr)
            return 1
        if mode == 'b64':
            import base64

            parts[ph] = 'data:image/jpeg;base64,' + base64.b64encode(path.read_bytes()).decode('ascii')
            continue
        text = path.read_text(encoding='utf-8')
        if mode == 'compact':
            text = json.dumps(json.loads(text), ensure_ascii=False, separators=(',', ':'))
        else:
            # Embedded source code must not contain </script> (would terminate script block prematurely)
            if '</script' in text.lower():
                print('ERROR: %s contains </script>, cannot embed' % path.name, file=sys.stderr)
                return 1
        parts[ph] = text

    html = template
    for ph, text in parts.items():
        html = html.replace(ph, text, 1)

    OUTPUT_HTML.write_text(html, encoding='utf-8')

    manifest = json.loads(MANIFEST_PATH.read_text(encoding='utf-8'))
    old_type = manifest.get('configuration', {}).get('type')
    manifest['configuration'] = {
        'type': 'raw',
        'name': 'BlackIce Settings',
        'data': html,
    }
    MANIFEST_PATH.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + '\n',
        encoding='utf-8',
    )

    schema = json.loads(SCHEMA_PATH.read_text(encoding='utf-8'))
    n_keys = [0]

    def count(items):
        for it in items:
            n_keys[0] += 1
            if it['type'] == 'toggle-section':
                count(it['items'])

    for g in schema['groups']:
        count(g['items'])
    print('Panel generated: %s (%d KB)' % (OUTPUT_HTML.relative_to(ROOT), len(html) // 1024))
    print('komari-theme.json: configuration.type %s -> raw, %d groups %d keys'
          % (old_type, len(schema['groups']), n_keys[0]))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
