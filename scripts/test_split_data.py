# Site/app split tests, integrated 63 resorts (2026-12-15).
# Shinetsu: union 47 -> site 45 (suhara/iizuna, no gala/tambara) +
# app old 45 (gala/tambara, no suhara/iizuna); okutone/palcall in both.
# Hokkaido: 18 -> site 18 + app 14 (no horotachi/canmore/wassamu/hinata).
# Synthetic rosters and /tmp JSON only; no forecast numbers, no network.
import copy, importlib.util, json, sys, tempfile, unittest.mock as m
from datetime import date, timedelta
from pathlib import Path

spec = importlib.util.spec_from_file_location('f', Path(__file__).with_name('fetch_forecast.py'))
f = importlib.util.module_from_spec(spec); spec.loader.exec_module(f)

NEW4 = ['horotachi', 'canmore', 'wassamu', 'hinata']
SH = {'edition': 'shinetsu', 'output': 'data-site.json', 'app_output': 'data.json',
      'site_exclude_slugs': ['gala', 'tambara'], 'app_exclude_slugs': ['suhara', 'iizuna'],
      'resorts': [{'slug': s} for s in
                  [f'r{i}' for i in range(41)] + ['okutone', 'palcall', 'gala', 'tambara', 'suhara', 'iizuna']]}
HK = {'edition': 'hokkaido', 'output': 'hokkaido/data-site.json', 'app_output': 'hokkaido/data.json',
      'app_exclude_slugs': NEW4,
      'resorts': [{'slug': s} for s in [f'h{i}' for i in range(14)] + NEW4]}

def out(c, gen='2026-12-15T17:00:00+09:00', base=None):
    base = base or date(2026, 12, 16)
    dates = [(base + timedelta(days=i)).isoformat() for i in range(9)]
    return {'edition': c['edition'], 'generated_at': gen, 'jan': {},
            'resorts': {r['slug']: {'days': [{'d': d, 'pct': 1} for d in dates], 'today': None}
                        for r in c['resorts']}}

def read(td, rel):
    return json.loads((Path(td) / rel).read_text())

def write(td, rel, obj):
    p = Path(td) / rel; p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(obj if isinstance(obj, str) else json.dumps(obj)); return p

# --- steady split: slug sets, not just counts (Shinetsu is 45/45) ---
with tempfile.TemporaryDirectory() as td:
    f.write_outputs(SH, td, out(SH)); s, a = read(td, 'data-site.json'), read(td, 'data.json')
    assert len(s['resorts']) == 45 and {'suhara', 'iizuna', 'okutone', 'palcall'} <= set(s['resorts'])
    assert not {'gala', 'tambara'} & set(s['resorts'])
    assert len(a['resorts']) == 45 and {'gala', 'tambara', 'okutone', 'palcall'} <= set(a['resorts'])
    assert not {'suhara', 'iizuna'} & set(a['resorts'])
    assert s['generated_at'] == a['generated_at'] and len(set(s['resorts']) & set(a['resorts'])) == 43
    assert all(s['resorts'][k] == a['resorts'][k] for k in set(s['resorts']) & set(a['resorts']))
with tempfile.TemporaryDirectory() as td:
    f.write_outputs(HK, td, out(HK)); s, a = read(td, HK['output']), read(td, HK['app_output'])
    assert len(s['resorts']) == 18 and set(NEW4) <= set(s['resorts'])
    assert len(a['resorts']) == 14 and not set(NEW4) & set(a['resorts'])
    assert s['generated_at'] == a['generated_at']
    assert all(s['resorts'][k] == v for k, v in a['resorts'].items())

# --- bad config / bad generation refused before anything is written ---
for c in (SH, HK):
    bads = [dict(c, site_exclude_slugs=['x']), dict(c, app_exclude_slugs=['x']),
            dict(c, app_exclude_slugs=c['app_exclude_slugs'] * 2),
            dict(c, app_output=c['output']),
            dict(c, resorts=c['resorts'] + [c['resorts'][0]])]
    for bad in bads:
        try: f.split_outputs(bad, out(c)); assert False, bad
        except RuntimeError: pass
    short = out(c); short['resorts'].popitem()
    try: f.split_outputs(c, short); assert False
    except RuntimeError: pass

# --- no-split edition unchanged ---
with tempfile.TemporaryDirectory() as td:
    h = {'edition': 'hokkaido', 'output': 'hokkaido/data.json',
         'resorts': [{'slug': f'h{i}'} for i in range(14)]}
    f.write_outputs(h, td, out(h)); assert len(read(td, 'hokkaido/data.json')['resorts']) == 14

def run_main(td, c):
    Path(td, 'config').mkdir(exist_ok=True)
    Path(td, 'config', c['edition'] + '.json').write_text(json.dumps(c))
    with m.patch.object(sys, 'argv', ['x', '--edition', c['edition'], '--site-root', td,
                                      '--config-dir', f'{td}/config', '--skip-jan']), \
         m.patch.object(f, 'fetch_open_meteo', side_effect=RuntimeError('down')), \
         m.patch.object(f, 'fetch_met_norway', side_effect=RuntimeError('down2')):
        return f.main()

today = f.datetime.now(f.JST).date()
def fresh(c, gen='2026-12-15T17:00:00+09:00'):
    return out(c, gen=gen, base=today + timedelta(days=1))
def must_fail(td, c):
    try: run_main(td, c); assert False
    except RuntimeError: pass

# Shinetsu transition: old site47 + app45, fetch fails -> re-split 45/45
with tempfile.TemporaryDirectory() as td:
    o = fresh(SH); write(td, 'data-site.json', o)
    a = copy.deepcopy(o); a['resorts'] = {k: v for k, v in a['resorts'].items()
                                          if k not in ('suhara', 'iizuna')}
    write(td, 'data.json', a); assert run_main(td, SH) == 0
    s, a = read(td, 'data-site.json'), read(td, 'data.json')
    assert len(s['resorts']) == 45 and not {'gala', 'tambara'} & set(s['resorts'])
    assert len(a['resorts']) == 45 and {'gala', 'tambara'} <= set(a['resorts'])
# Shinetsu steady: 45+45 together are the union, fetch fails -> kept as is
with tempfile.TemporaryDirectory() as td:
    f.write_outputs(SH, td, fresh(SH)); assert run_main(td, SH) == 0
    assert len(read(td, 'data-site.json')['resorts']) == 45 and len(read(td, 'data.json')['resorts']) == 45
# Shinetsu, either side missing: its unique resorts cannot be invented,
# both providers down -> fail, surviving file byte-identical, nothing created
for gone, kept in [('data.json', 'data-site.json'), ('data-site.json', 'data.json')]:
    with tempfile.TemporaryDirectory() as td:
        f.write_outputs(SH, td, fresh(SH)); Path(td, gone).unlink()
        before = Path(td, kept).read_text(); must_fail(td, SH)
        assert Path(td, kept).read_text() == before and not Path(td, gone).exists()
# Shinetsu different generations, neither complete -> refused
with tempfile.TemporaryDirectory() as td:
    f.write_outputs(SH, td, fresh(SH))
    a = read(td, 'data.json'); a['generated_at'] = 'other'; write(td, 'data.json', a)
    assert f.kept_union(SH, td, [today + timedelta(days=i) for i in range(1, 10)]) is None
# Stale target dates -> not kept
with tempfile.TemporaryDirectory() as td:
    f.write_outputs(SH, td, out(SH, base=today + timedelta(days=30)))
    assert f.kept_union(SH, td, [today + timedelta(days=i) for i in range(1, 10)]) is None

# Hokkaido steady, fetch fails -> kept 18/14
with tempfile.TemporaryDirectory() as td:
    f.write_outputs(HK, td, fresh(HK)); assert run_main(td, HK) == 0
    assert len(read(td, HK['output'])['resorts']) == 18 and len(read(td, HK['app_output'])['resorts']) == 14
# Hokkaido site18 alone (app absent or corrupt) -> app14 repaired, same generation
for app in (None, '{corrupt'):
    with tempfile.TemporaryDirectory() as td:
        write(td, HK['output'], fresh(HK))
        if app is not None: write(td, HK['app_output'], app)
        assert run_main(td, HK) == 0
        s, a = read(td, HK['output']), read(td, HK['app_output'])
        assert len(a['resorts']) == 14 and not set(NEW4) & set(a['resorts'])
        assert a['generated_at'] == s['generated_at']
# Hokkaido interrupted write: complete site18, app14 from another generation
# -> app re-derived from the site generation (no provider switch, no mix)
with tempfile.TemporaryDirectory() as td:
    f.write_outputs(HK, td, fresh(HK))
    a = read(td, HK['app_output']); a['generated_at'] = 'other'; write(td, HK['app_output'], a)
    assert run_main(td, HK) == 0
    s, a = read(td, HK['output']), read(td, HK['app_output'])
    assert len(a['resorts']) == 14 and a['generated_at'] == s['generated_at']
# Hokkaido first run, no site file yet, only old app14: new 4 cannot be
# invented; both providers down -> fail, app byte-identical, no site file
with tempfile.TemporaryDirectory() as td:
    o = fresh(HK); o['resorts'] = {k: v for k, v in o['resorts'].items() if k not in NEW4}
    p = write(td, HK['app_output'], o); before = p.read_text(); must_fail(td, HK)
    assert p.read_text() == before and not (Path(td) / HK['output']).exists()

print('split tests OK shinetsu 45/45 hokkaido 18/14')
