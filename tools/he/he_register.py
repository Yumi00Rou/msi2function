"""Automatic H&E -> MSI registration with SimpleITK (Mattes mutual information).

  python he_register.py request.json

request.json:
  {"msi": "<msi image .npy (float, rows = y, cols = x) or .png>",
   "he": "<H&E image (PNG/JPEG/TIFF), already downsampled for registration>",
   "he_scale": 1.0,          # ORIGINAL H&E pixels per pixel of this image (e.g. 8 for a 1/8 thumbnail)
   "init": [[a, b, c], [d, e, f]] or null,   # optional affine MSI(x, y) -> H&E(u, v) in ORIGINAL H&E pixels,
                                             # e.g. from landmarks; without it the images are aligned by moments
   "transform": "affine" | "similarity",   # similarity stops after stage 1 (no shear / anisotropic scale)
   "result": "<output .json>"}

result.json:
  {"affine": [[a, b, c], [d, e, f]],  # MSI grid (x, y) -> ORIGINAL H&E pixel (u, v): u = a*x + b*y + c, v = d*x + e*y + f
   "metric": <final Mattes MI (lower is better)>, "iterations": n, "stop": "<optimizer stop condition>",
   "tool": "SimpleITK", "version": "<SimpleITK version>"}

Coordinates: MSI pixel (x, y) are grid indices (x - xmin, y - ymin) at pixel centres; H&E (u, v) are
continuous coordinates of the original image where pixel (column j, row i) covers [j, j+1) x [i, i+1)
(QuPath's convention), so the centre of pixel k of the downsampled image is at (k + 0.5) * he_scale. The H&E is turned into a tissue-likelihood image
(1 - luminance, so stained tissue is bright like the MSI TIC); mutual information does not need the
two intensities to be related linearly.
"""
import json
import sys

import numpy as np
import SimpleITK as sitk


def read_msi(path):
    if path.endswith('.npy'):
        a = np.load(path).astype(np.float32)
    else:
        a = sitk.GetArrayFromImage(sitk.ReadImage(path, sitk.sitkFloat32))
        if a.ndim == 3:
            a = a.mean(axis=2)
    a = np.nan_to_num(a, nan=0.0)
    hi = np.percentile(a[a > 0], 99) if np.any(a > 0) else 1.0
    return sitk.GetImageFromArray(np.clip(a / (hi or 1.0), 0, 1).astype(np.float32))


def read_he(path):
    img = sitk.ReadImage(path)
    a = sitk.GetArrayFromImage(img).astype(np.float32)
    if a.ndim == 3:  # RGB(A) -> luminance
        a = a[..., :3] @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    a = a / (a.max() or 1.0)
    out = sitk.GetImageFromArray((1.0 - a).astype(np.float32))
    out.SetOrigin((0.5, 0.5))  # pixel k covers [k, k+1) * he_scale of the original: centre at k + 0.5
    return out


def to_sitk_affine(m, scale):
    """Affine MSI -> original H&E pixels, as an ITK transform MSI -> this (downsampled) image."""
    t = sitk.AffineTransform(2)
    t.SetMatrix([m[0][0] / scale, m[0][1] / scale, m[1][0] / scale, m[1][1] / scale])
    t.SetTranslation([m[0][2] / scale, m[1][2] / scale])
    return t


def main(req_path):
    with open(req_path, encoding='utf8') as f:
        req = json.load(f)
    scale = float(req.get('he_scale') or 1.0)
    fixed = read_msi(req['msi'])
    moving = read_he(req['he'])
    def run(transform, iters):
        reg = sitk.ImageRegistrationMethod()
        reg.SetMetricAsMattesMutualInformation(numberOfHistogramBins=32)
        reg.SetMetricSamplingStrategy(reg.RANDOM)
        reg.SetMetricSamplingPercentage(0.5, seed=1)
        reg.SetInterpolator(sitk.sitkLinear)
        reg.SetOptimizerAsRegularStepGradientDescent(learningRate=1.0, minStep=1e-4, numberOfIterations=iters,
                                                      relaxationFactor=0.6, gradientMagnitudeTolerance=1e-8)
        reg.SetOptimizerScalesFromPhysicalShift()
        reg.SetShrinkFactorsPerLevel([2, 1])
        reg.SetSmoothingSigmasPerLevel([1, 0])
        reg.SetInitialTransform(transform, inPlace=True)
        reg.Execute(fixed, moving)
        return reg

    if req.get('init'):
        init = to_sitk_affine(req['init'], scale)   # from landmarks: refine the affine directly
    else:
        # stage 1: similarity (rotation, uniform scale, shift) from image moments and tissue areas
        sim = sitk.CenteredTransformInitializer(fixed, moving, sitk.Similarity2DTransform(),
                                                sitk.CenteredTransformInitializerFilter.MOMENTS)
        fa = float(np.sum(sitk.GetArrayFromImage(fixed) > 0.02))   # MSI: every measured tissue pixel
        ma = float(np.sum(sitk.GetArrayFromImage(sitk.OtsuThreshold(moving, 0, 1))))
        if fa > 0 and ma > 0:
            sim.SetScale(float(np.sqrt(ma / fa)))
        # rotation is not observable from moments: short runs from every 15 degrees, keep the best
        best = None
        for deg in range(-180, 180, 15):
            cand = sitk.Similarity2DTransform(sim)
            cand.SetAngle(np.radians(deg))
            r = run(cand, 60)
            if best is None or r.GetMetricValue() < best[0]:
                best = (r.GetMetricValue(), cand)
        sim = best[1]
        run(sim, 300)
        init = sitk.AffineTransform(2)
        init.SetMatrix(sim.GetMatrix()); init.SetTranslation(sim.GetTranslation()); init.SetCenter(sim.GetCenter())
    transform = init
    if (req.get('transform') or 'affine') == 'affine':   # stage 2: full affine
        reg = run(transform, 400)
    else:
        reg = None

    # Compose into a plain 2x3 matrix, then rescale to original H&E pixels.
    a = transform
    m = np.array(a.GetMatrix()).reshape(2, 2)
    c = np.array(a.GetCenter()); tr = np.array(a.GetTranslation())
    off = tr + c - m @ c  # ITK: T(p) = M (p - c) + c + t
    affine = [[float(m[0, 0] * scale), float(m[0, 1] * scale), float(off[0] * scale)],
              [float(m[1, 0] * scale), float(m[1, 1] * scale), float(off[1] * scale)]]
    out = {'affine': affine, 'metric': float(reg.GetMetricValue()) if reg else None,
           'iterations': int(reg.GetOptimizerIteration()) if reg else 0,
           'stop': reg.GetOptimizerStopConditionDescription() if reg else 'similarity only',
           'tool': 'SimpleITK', 'version': sitk.Version_VersionString()}
    with open(req['result'], 'w', encoding='utf8') as f:
        json.dump(out, f, indent=2)
    print(json.dumps(out))


if __name__ == '__main__':
    main(sys.argv[1])
