# SpatialMetabo demo data

**Simulated data.** Use them to learn and test the app, never to draw biological conclusions. This folder ships read-only inside the app (`Resources/tools/demo`). The app never runs on these files directly:
- To test the workflow, create an empty project and add the .imzML in Step 01; the import **copies** the files into the project folder.
- The Tools page reads `kidney_neg` in place, without changing it.

## Contents

```
demo/
  README.md
  scripts/
    generate_demo.R          # builds workflow/* (fixed seeds 20261208 / 20261209)
    run_demo_pipeline.py     # runs steps 01–06 like the app; --write-expected refreshes expected/
    make_tool_presets.py     # builds tools/* from kidney_neg and its step 03 result
  workflow/
    kidney_neg/              # negative ion: kidney_neg.imzML + .ibd, labels.tsv, compounds.tsv
    kidney_pos/              # positive ion: kidney_pos.imzML + .ibd, labels.tsv, compounds.tsv
  tools/
    rois_example.json        # Cortex, Medulla and Vessel ROIs (grid coordinates) + default groups
    tool_defaults.json       # preset m/z for Ion image, Segmentation and Differential settings
    mass_examples.json       # example formula and observed m/z for the Mass calculator
  expected/
    kidney_neg/summary.json  # key numbers of every step, for the smoke test
    kidney_pos/summary.json
```

## The data

The simulated tissue is a kidney-like section on a 110 × 80 grid. It has an outer cortex, an inner medulla with radial rays, and five small vessels; there are no pixels outside the tissue.

- **Pixels and regions:** 5,311 pixels with region labels: cortex 3,072, medulla 2,134, VESSEL 105.
- **Planted compounds:** 72 features sit exactly on the [M−H]⁻ (negative) or [M+H]⁺ (positive) m/z of real HMDB compounds that have a vector in the reference vector library. There are 24 compounds from each of three chemical super classes, and each class has its own spatial pattern:

  | Super class | Where it is higher |
  |---|---|
  | Lipids | Cortex, strongest at the rim |
  | Organic acids | Medulla, strongest near the hilum |
  | Organoheterocyclic compounds | Half in cortex, half in medulla, all strongest at the vessel walls |

- **Noise:** 16 noise m/z with no library ion within 50 ppm.
- **m/z range:** negative 151.00–872.36; positive 150.02–882.43. 88 m/z in each; continuous, centroided imzML with the polarity cvParam.
- **Size:** about 19 MB in total.
- **Answer key:** `compounds.tsv` lists every simulated feature.
- **Same data as before:** `kidney_neg` matches the earlier bundled demo (`tools/msidataset/demo_negative`, removed 2026-12-09): same algorithm, same seed.

Regenerate (needs the msidataset reference pack and Cardinal 3):

```
Rscript tools/demo/scripts/generate_demo.R <reference root>
python tools/demo/scripts/run_demo_pipeline.py kidney_neg <reference root> <work dir> --write-expected
python tools/demo/scripts/make_tool_presets.py <work dir>
```

## Expected results (steps 01–06, cortex vs medulla, VESSEL left out)

| Step | kidney_neg | kidney_pos |
|---|---|---|
| 02 Regions | 3 regions | 3 regions |
| 03 Region differences | 72 DE features (all planted compounds; none of the 16 noise m/z) | 72 |
| 04 Pseudo-MS2 & library | 667 pseudo-MS2 pairs, 0 library hits | 665 pairs, 3 hits |
| 05 Candidates (MFC) | 177 kept candidates; 72 / 72 planted compounds among them | 331; 72 / 72 |
| 06 Modules & evidence | k = 7, 7 modules | k = 7, 7 modules |

Run time on the development PC (Windows, step by step as the app runs them): about 4.1 minutes for kidney_neg and 5.4 minutes for kidney_pos.

## Smoke test

`go test -run TestDemoSmoke .` with `DEMO_SMOKE=neg` (or `pos`) and the dev variables (`MSI2FUNCTION_RSCRIPT`, `_R_LIBS`, `_RUN_STAGE`, `_REF_ROOT`) does the following:
1. Creates a project from the demo exactly as the New project card does.
2. Runs steps 01–06 with the app's runner.
3. Compares each step with `expected/<demo>/summary.json`, using these tolerances:

   | Value | Tolerance |
   |---|---|
   | Regions, DE features | Exact |
   | Matching and candidate counts | ±10 % (at least ±3) |
   | k and number of modules | ±1 |
   | Planted compounds found | At most 2 fewer |

The macOS CI also runs steps 01–03 on `kidney_neg.imzML` and checks for 72 DE features.
