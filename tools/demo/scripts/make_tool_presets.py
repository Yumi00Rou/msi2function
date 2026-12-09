#!/usr/bin/env python3
# Builds tools/demo/tools/{rois_example.json, tool_defaults.json, mass_examples.json}
# from the kidney_neg labels and its step 03 result.
#   python tools/demo/scripts/make_tool_presets.py <work dir of run_demo_pipeline.py kidney_neg>
import csv, json, sys, os
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
WORK = sys.argv[1]
lab = list(csv.DictReader(open(f'{REPO}/tools/demo/workflow/kidney_neg/labels.tsv', encoding='utf8'), delimiter='\t'))
xs = [int(r['x']) for r in lab]; ys = [int(r['y']) for r in lab]
xmin, ymin = min(xs), min(ys)
W, H = max(xs) - xmin + 1, max(ys) - ymin + 1
reg = {(int(r['x']) - xmin, int(r['y']) - ymin): r['region'] for r in lab}   # grid cell coords


def pure_square(region, size, prefer):
    """Top-left (gx, gy) of a size x size block entirely in `region`, nearest to `prefer`."""
    best = None
    for gy in range(H - size + 1):
        for gx in range(W - size + 1):
            if all(reg.get((gx + i, gy + j)) == region for i in range(size) for j in range(size)):
                d = (gx + size / 2 - prefer[0]) ** 2 + (gy + size / 2 - prefer[1]) ** 2
                if best is None or d < best[0]:
                    best = (d, gx, gy)
    return best[1:]


def rect(gx, gy, size):
    return [[gx, gy], [gx + size, gy], [gx + size, gy + size], [gx, gy + size]]


cx, cy = 55 - xmin, 40 - ymin
cort = pure_square('cortex', 12, (cx - 42, cy))           # left rim
med = pure_square('medulla', 12, (cx, cy))               # centre
ves = pure_square('VESSEL', 3, (40 - xmin, 28 - ymin))   # a vessel
rois = [
    {'id': 'demo-cortex', 'name': 'Cortex', 'color': '#E69F00', 'shape': {'kind': 'rect', 'points': rect(*cort, 12)}},
    {'id': 'demo-medulla', 'name': 'Medulla', 'color': '#56B4E9', 'shape': {'kind': 'rect', 'points': rect(*med, 12)}},
    {'id': 'demo-vessel', 'name': 'Vessel', 'color': '#009E73', 'shape': {'kind': 'rect', 'points': rect(*ves, 3)}},
]
de = list(csv.DictReader(open(f'{WORK}/s3/out/de_features.tsv', encoding='utf8'), delimiter='\t'))
de = [r for r in de if r['is_de'] == 'TRUE']
top = max(de, key=lambda r: abs(float(r['log2fc'])))
comp = {r['mz']: r for r in csv.DictReader(open(f'{REPO}/tools/demo/workflow/kidney_neg/compounds.tsv', encoding='utf8'), delimiter='\t')}
name = next((c['name'] for m, c in comp.items() if abs(float(m) - float(top['mz'])) < 1e-3), '')
out = f'{REPO}/tools/demo/tools'
os.makedirs(out, exist_ok=True)
json.dump({'dataset': 'kidney_neg', 'grid': {'width': W, 'height': H, 'xmin': xmin, 'ymin': ymin,
           'note': 'points are grid coordinates: x - xmin, y - ymin; pixel (i, j) covers [i, i+1) x [j, j+1)'},
           'rois': rois, 'groups': {'a': 'Cortex', 'b': 'Medulla'}},
          open(f'{out}/rois_example.json', 'w', newline='\n'), indent=2)
json.dump({'dataset': 'kidney_neg',
           'ion_image': {'mz': float(top['mz']), 'compound': name, 'log2fc_medulla_vs_cortex': round(float(top['log2fc']), 3),
                         'higher_in': top['direction'], 'tol': 10, 'unit': 'ppm', 'normalize': 'tic', 'cmap': 'viridis'},
           'segmentation': {'method': 'kmeans', 'k': 3, 'r': 1, 'seed': 1},
           'differential': {'method': 'wilcoxon', 'fc': 1, 'padj': 0.05}},
          open(f'{out}/tool_defaults.json', 'w', newline='\n'), indent=2)
# Mass calculator: a planted compound of the demo with its formula is not in compounds.tsv, so use
# well-known metabolites (monoisotopic values checked with the app's calculator).
json.dump({'formula': 'C6H12O6', 'formula_name': 'Glucose', 'ion_mode': 'negative',
           'observed_mz': 179.0560, 'theoretical_mz': 179.056112, 'observed_note': '[M-H]- of glucose',
           'examples': [{'name': 'Glucose', 'formula': 'C6H12O6'}, {'name': 'Palmitic acid', 'formula': 'C16H32O2'},
                        {'name': 'Taurine', 'formula': 'C2H7NO3S'}, {'name': 'Glutamic acid', 'formula': 'C5H9NO4'}]},
          open(f'{out}/mass_examples.json', 'w', newline='\n'), indent=2)
print('grid', W, H, 'xmin', xmin, 'ymin', ymin)
print('rois', [(r['name'], r['shape']['points'][0]) for r in rois])
print('ion m/z', top['mz'], name, top['log2fc'], top['direction'])
