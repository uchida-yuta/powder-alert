import importlib.util,json,sys,tempfile
from pathlib import Path
from datetime import date,timedelta
spec=importlib.util.spec_from_file_location('f',Path(__file__).with_name('fetch_forecast.py')); f=importlib.util.module_from_spec(spec); spec.loader.exec_module(f)
def cfg(n=47,split=True):
 c={'edition':'shinetsu','output':'data-site.json','resorts':[{'slug':('suhara' if i==45 else 'iizuna' if i==46 else f'r{i}')} for i in range(n)]}
 if split: c.update(app_output='data.json',app_exclude_slugs=['suhara','iizuna'])
 return c
def out(c,gen='2026-12-15T17:00:00+09:00'):
 dates=[(date(2026,12,16)+timedelta(days=i)).isoformat() for i in range(9)]
 return {'edition':c['edition'],'generated_at':gen,'resorts':{r['slug']:{'days':[{'d':d,'pct':1} for d in dates],'today':None} for r in c['resorts']},'jan':{}}
# 47->45 same generation
with tempfile.TemporaryDirectory() as td:
 c=cfg(); f.write_outputs(c,td,out(c)); s=json.load(open(f'{td}/data-site.json')); a=json.load(open(f'{td}/data.json'))
 assert len(s['resorts'])==47 and len(a['resorts'])==45 and not {'suhara','iizuna'}&set(a['resorts']) and s['generated_at']==a['generated_at']
 assert all(s['resorts'][k]==v for k,v in a['resorts'].items())
 # kept-site repair path equivalent: missing app re-derived
 Path(td,'data.json').unlink(); _,app=f.split_outputs(c,s); f.write_json_atomic(Path(td)/'data.json',app); assert len(json.load(open(f'{td}/data.json'))['resorts'])==45
# bad config refused before write
for bad in [dict(cfg(),app_exclude_slugs=['x']),dict(cfg(),app_output='data-site.json')]:
 try: f.split_outputs(bad,out(cfg())); assert False
 except RuntimeError: pass
# Hokkaido no split
with tempfile.TemporaryDirectory() as td:
 c={'edition':'hokkaido','output':'hokkaido/data.json','resorts':[{'slug':f'h{i}'} for i in range(14)]}
 f.write_outputs(c,td,out(c)); assert len(json.load(open(f'{td}/hokkaido/data.json'))['resorts'])==14 and not Path(td,'data.json').exists()
# main: fetch failure + covering site + absent app => app45; failure + no site => existing app untouched
import unittest.mock as m
def run_main(td,c):
 Path(td,'config').mkdir(exist_ok=True); Path(td,'config/shinetsu.json').write_text(json.dumps(c))
 with m.patch.object(sys,'argv',['x','--edition','shinetsu','--site-root',td,'--config-dir',f'{td}/config','--skip-jan']), m.patch.object(f,'fetch_open_meteo',side_effect=RuntimeError('down')), m.patch.object(f,'fetch_met_norway',side_effect=RuntimeError('down2')):
  # align target dates to real today by monkeypatching existing test data dates externally
  return f.main()
with tempfile.TemporaryDirectory() as td:
 c=cfg(); o=out(c); today=f.datetime.now(f.JST).date(); dates=[(today+timedelta(days=i)).isoformat() for i in range(1,10)]
 for r in o['resorts'].values(): r['days']=[{'d':d} for d in dates]
 Path(td,'data-site.json').write_text(json.dumps(o)); assert run_main(td,c)==0; assert len(json.load(open(f'{td}/data.json'))['resorts'])==45
with tempfile.TemporaryDirectory() as td:
 c=cfg(); Path(td,'data.json').write_text('{"keep":45}')
 try: run_main(td,c); assert False
 except RuntimeError: pass
 assert Path(td,'data.json').read_text()=='{"keep":45}' and not Path(td,'data-site.json').exists()
print('split tests OK')
