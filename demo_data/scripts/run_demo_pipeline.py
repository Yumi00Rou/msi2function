#!/usr/bin/env python3
"""Run the demo through steps 01-06 exactly as the app does (run_stage.R, one call per
step, shared cache) and summarise each step's manifest.

  python demo_data/scripts/run_demo_pipeline.py <demo_data_neg|demo_data_pos> <reference root> <work dir>
      [--write-expected] [--rscript PATH] [--rlibs DIR]

Writes <work>/summary.json (with the seconds of every step); with --write-expected also
demo_data/<folder>/expected/summary.json. The Go smoke test (TestDemoSmoke in demo_test.go)
compares a fresh run in the app with that file.
"""
import argparse
import json
import os
import subprocess
import sys
import time

STEPS = [('s1', 'read_msi_data'), ('s2', 'define_roi'), ('s3', 'detect_de_features'),
         ('s4', 'match_spectral_library'), ('s5', 'calculate_mfc'), ('s6', 'build_llm_evidence')]
HERE = os.path.dirname(os.path.abspath(__file__))
DEMO = os.path.dirname(HERE)
REPO = os.path.dirname(DEMO)


def summarise(manifest):
    files = {f['name']: f.get('rows') for f in manifest.get('files', []) if f.get('rows') is not None}
    return {'status': manifest.get('status'), 'counts': manifest.get('counts') or {}, 'rows': files}


def planted_found(demo_dir, candidates):
    """How many simulated compounds (compounds.tsv) appear among the MFC candidates."""
    import csv
    with open(f'{demo_dir}/compounds.tsv', encoding='utf8') as f:
        truth = [r['HMDB_ID'] for r in csv.DictReader(f, delimiter='	') if r['HMDB_ID']]
    with open(candidates, encoding='utf8') as f:
        found = {r['HMDB_ID'] for r in csv.DictReader(f, delimiter='	')}
    return {'found': sum(1 for t in truth if t in found), 'planted': len(truth)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('demo')
    ap.add_argument('ref')
    ap.add_argument('work')
    ap.add_argument('--write-expected', action='store_true')
    ap.add_argument('--rscript', default=os.environ.get('MSI2FUNCTION_RSCRIPT', 'Rscript'))
    ap.add_argument('--rlibs', default=os.environ.get('MSI2FUNCTION_R_LIBS', ''))
    a = ap.parse_args()
    mode = 'positive' if a.demo.endswith('_pos') else 'negative'
    d = os.path.join(DEMO, a.demo).replace('\\', '/')
    stem = next(f[:-6] for f in os.listdir(d) if f.endswith('.imzML'))
    ref = a.ref.replace('\\', '/')
    work = os.path.abspath(a.work).replace('\\', '/')
    os.makedirs(work, exist_ok=True)
    pipeline = {
        'input': {'path': f'{d}/{stem}.imzML', 'format': 'imzml', 'mz': None},
        'labels': f'{d}/labels.tsv',
        'de': {'regions': ['cortex', 'medulla'], 'exclude': ['VESSEL']},
        'ion_mode': mode,
        'spectral': {'workers': 1},
        'vector_library': f'{ref}/vector_library',
        'evidence': {'hmdb_pathways': f'{ref}/pathways/hmdb_pathways.tsv', 'reactome_mapping': f'{ref}/pathways/hmdb_reactome.tsv'},
        'resources': f'{ref}/positive/resources.yaml' if mode == 'positive' else None,
    }
    env = dict(os.environ, MSIDATASET_REFERENCE_ROOT=ref, LANG='en_US.UTF-8')
    if a.rlibs:
        env['R_LIBS'] = a.rlibs
    summary = {'demo': a.demo, 'ion_mode': mode, 'steps': {}}
    total = 0.0
    for step, to in STEPS:
        run = f'{work}/{step}'
        os.makedirs(run, exist_ok=True)
        cfg = {'step': step, 'to': to, 'cache_dir': f'{work}/cache', 'pipeline': pipeline,
               'versions': {'tool': 'demo', 'reference': 'demo'}}
        with open(f'{run}/config.json', 'w') as f:
            json.dump(cfg, f)
        t = time.time()
        p = subprocess.run([a.rscript, f'{REPO}/tools/msidataset/run_stage.R', '--config', f'{run}/config.json',
                            '--outdir', f'{run}/out'], capture_output=True, text=True, encoding='utf8',
                           errors='replace', env=env)
        dt = time.time() - t
        total += dt
        with open(f'{run}/out/manifest.json', encoding='utf8') as f:
            m = json.load(f)
        s = summarise(m)
        s['exit'] = p.returncode
        s['seconds'] = round(dt, 1)
        summary['steps'][step] = s
        if step == 's5' and p.returncode == 0:
            s['planted_found'] = planted_found(d, f'{run}/out/mfc_candidates.tsv')
        print(f'{step} exit={p.returncode} {dt:6.1f}s status={s["status"]} counts={s["counts"]} rows={s["rows"]}', flush=True)
        if p.returncode not in (0, 3):
            print(p.stderr[-2000:], file=sys.stderr)
            break
    summary['seconds'] = round(total, 1)
    with open(f'{work}/summary.json', 'w') as f:
        json.dump(summary, f, indent=2)
    print(f'total {total:.1f}s')
    if a.write_expected:
        out = os.path.join(DEMO, a.demo, 'expected')
        os.makedirs(out, exist_ok=True)
        with open(os.path.join(out, 'summary.json'), 'w', newline='\n') as f:
            json.dump({k: ({st: {kk: vv for kk, vv in sv.items() if kk != 'seconds'} for st, sv in v.items()} if k == 'steps' else v)
                       for k, v in summary.items() if k != 'seconds'}, f, indent=2)
            f.write('\n')
        print('wrote', os.path.join(out, 'summary.json'))


if __name__ == '__main__':
    main()
