# SpatialMetabo Tools: stand-alone analyses on one imzML dataset (Cardinal 3 + uwot).
# Loaded by tools_worker.R. The R code view in the app copies the functions below
# verbatim (blocks between "# ---- fn: <name>" and "# ---- end") plus the call it ran.
#
# Pixel identity: grid cell = (y - ymin) * width + (x - xmin), 0-based, row-major.

# ---- fn: mt_load ----
# Reads an imzML (+ .ibd) in place, builds a sorted (m/z, intensity, pixel) index
# for fast ion images, and an aligned peak matrix (Cardinal peakAlign / peakProcess)
# that the other tools share. The peak matrix is cached as .rds in cache_dir.
# A pixel CSV (no header: x, y, TIC, one intensity column per m/z; as read by
# msidataset::read_msi_data) needs mz: the m/z list file or the values; its
# columns are the peak matrix as they are.
mt_load <- function(path, cache_dir = NULL, tolerance_ppm = 10, freq_min = 0.01,
                    progress = function(fraction, stage) invisible(NULL), workers = 4L, mz = NULL) {
  suppressPackageStartupMessages(library(Cardinal))
  setCardinalVerbose(FALSE)
  progress(0.02, "read")
  if (grepl("\\.csv$", path, ignore.case = TRUE)) {
    raw <- data.table::fread(path, header = FALSE, data.table = FALSE, showProgress = FALSE)
    if (ncol(raw) < 4L) stop("The pixel CSV needs x, y, TIC and at least one intensity column.")
    if (is.character(mz) && length(mz) == 1L) {
      mz_tab <- data.table::fread(mz, data.table = FALSE)
      mz <- if ("mz" %in% names(mz_tab)) mz_tab$mz else mz_tab[[ncol(mz_tab)]]
    }
    mz <- as.numeric(unlist(mz))
    M <- unname(t(as.matrix(raw[, -(1:3), drop = FALSE]))); storage.mode(M) <- "double"
    if (length(mz) != nrow(M)) stop("The m/z list does not match the intensity columns of the pixel CSV.")
    co <- data.frame(x = as.integer(raw[[1]]), y = as.integer(raw[[2]]))
    xmin <- min(co$x); ymin <- min(co$y)
    width <- as.integer(max(co$x) - xmin + 1); height <- as.integer(max(co$y) - ymin + 1)
    cell <- as.integer((co$y - ymin) * width + (co$x - xmin))
    if (anyDuplicated(cell)) stop("Several pixels share the same x, y position.")
    progress(1, "done")
    return(list(path = path, width = width, height = height, cell = cell, xmin = xmin, ymin = ymin,
                index = list(feature_mz = mz, spectra = M), tic = as.numeric(raw[[3]]),
                rms = sqrt(as.numeric(colMeans(M^2))), peaks = list(mz = mz, M = M),
                ion_mode = "unknown", pixel_size = NA_real_, mz_range = range(mz), centroided = TRUE))
  }
  x <- readMSIData(path)
  co <- as.data.frame(coord(x))
  if ("z" %in% names(co) && length(unique(co$z)) > 1) stop("3-D imzML files (several z planes) are not supported.")
  xmin <- min(co$x); ymin <- min(co$y)
  width <- as.integer(max(co$x) - xmin + 1); height <- as.integer(max(co$y) - ymin + 1)
  cell <- as.integer((co$y - ymin) * width + (co$x - xmin))
  if (anyDuplicated(cell)) stop("Several spectra share the same x, y position.")
  progress(0.15, "index")
  if (is(x, "MSImagingArrays")) {
    m <- as.list(mz(x)); v <- as.list(intensity(x))
    n <- lengths(m)
    allm <- unlist(m, use.names = FALSE); alli <- unlist(v, use.names = FALSE)
    pix <- rep.int(seq_along(m), n)
    o <- order(allm)
    index <- list(mz = allm[o], int = alli[o], pix = pix[o])
    tic <- as.numeric(vapply(v, sum, numeric(1)))
    rms <- sqrt(as.numeric(vapply(v, function(a) mean(a^2), numeric(1))))
    rm(m, v, allm, alli, pix, o)
  } else {
    S <- spectra(x)
    index <- list(feature_mz = mz(x), spectra = S)
    tic <- as.numeric(colSums(as.matrix(S)))
    rms <- sqrt(as.numeric(colMeans(as.matrix(S)^2)))
  }
  key <- NULL; peaks <- NULL
  if (!is.null(cache_dir)) {
    fi <- file.info(c(path, sub("\\.imzML$", ".ibd", path, ignore.case = TRUE)))
    key <- file.path(cache_dir, paste0(digest::digest(list(normalizePath(path), fi$size, as.numeric(fi$mtime), tolerance_ppm, freq_min)), ".rds"))
    if (file.exists(key)) peaks <- tryCatch(readRDS(key), error = function(e) NULL)
  }
  if (is.null(peaks)) {
    progress(0.3, "peaks")
    bp <- if (workers > 1L) BiocParallel::SnowParam(workers = workers) else BiocParallel::SerialParam()
    pk <- if (isTRUE(centroided(x)) && is(x, "MSImagingExperiment")) {
      # continuous + centroided: every pixel already shares one peak list
      featureData(x)$freq <- as.numeric(rowMeans(as.matrix(spectra(x)) > 0))
      x
    } else if (isTRUE(centroided(x))) {
      peakAlign(x, tolerance = tolerance_ppm, units = "ppm", BPPARAM = bp)
    } else {
      peakProcess(x, SNR = 3, tolerance = tolerance_ppm, units = "ppm", BPPARAM = bp)
    }
    pk <- subsetFeatures(pk, featureData(pk)$freq >= freq_min)
    progress(0.85, "matrix")
    peaks <- list(mz = as.numeric(mz(pk)), M = as.matrix(spectra(pk)))
    if (!is.null(key)) { dir.create(cache_dir, recursive = TRUE, showWarnings = FALSE); saveRDS(peaks, key) }
  }
  if (!length(peaks$mz)) stop("No peaks were found in this dataset.")
  head <- tryCatch(readLines(path, n = 600, warn = FALSE), error = function(e) character(0))
  pos <- sum(grepl("MS:1000130", head)); neg <- sum(grepl("MS:1000129", head))
  ion_mode <- if (pos > neg) "positive" else if (neg > pos) "negative" else "unknown"
  px <- tryCatch(as.numeric(experimentData(x)$pixelSize), error = function(e) NA_real_)
  progress(1, "done")
  list(path = path, width = width, height = height, cell = cell, xmin = xmin, ymin = ymin,
       index = index, tic = tic, rms = rms, peaks = peaks, ion_mode = ion_mode,
       pixel_size = if (length(px) == 1 && is.finite(px)) px else NA_real_,
       mz_range = range(peaks$mz), centroided = isTRUE(centroided(x)))
}
# ---- end

# ---- fn: mt_grid ----
# Per-pixel values -> width * height grid (NA where there is no pixel).
mt_grid <- function(ds, values) {
  g <- rep(NA_real_, ds$width * ds$height)
  g[ds$cell + 1L] <- values
  g
}
# ---- end

# ---- fn: mt_ion ----
# Summed intensity of one m/z window in every pixel, optionally normalised.
mt_ion <- function(ds, mz, tol = 10, unit = c("ppm", "da"), normalize = c("none", "tic", "rms")) {
  unit <- match.arg(unit); normalize <- match.arg(normalize)
  half <- if (unit == "ppm") mz * tol * 1e-6 else tol
  lo <- mz - half; hi <- mz + half
  n <- length(ds$cell)
  if (!is.null(ds$index$mz)) {
    a <- findInterval(lo, ds$index$mz, left.open = TRUE) + 1L
    b <- findInterval(hi, ds$index$mz)
    out <- numeric(n)
    if (b >= a) {
      s <- rowsum(ds$index$int[a:b], ds$index$pix[a:b])
      out[as.integer(rownames(s))] <- s[, 1]
    }
  } else {
    k <- which(ds$index$feature_mz >= lo & ds$index$feature_mz <= hi)
    out <- if (length(k)) as.numeric(colSums(as.matrix(ds$index$spectra[k, , drop = FALSE]))) else numeric(n)
  }
  if (normalize == "tic") out <- out / pmax(ds$tic, 1e-12) * stats::median(ds$tic)
  if (normalize == "rms") out <- out / pmax(ds$rms, 1e-12) * stats::median(ds$rms)
  out
}
# ---- end

# ---- fn: mt_ion_image ----
# Ion images for up to three m/z values (RGB overlay when more than one).
# Colour range: 0 to the `upper` quantile of the non-zero intensities.
mt_ion_image <- function(ds, mz, tol = 10, unit = "ppm", normalize = "none", upper = 0.99) {
  layers <- lapply(mz, function(m) {
    v <- mt_ion(ds, m, tol, unit, normalize)
    nz <- v[v > 0]
    hi <- if (length(nz)) as.numeric(stats::quantile(nz, upper, names = FALSE)) else 1
    list(mz = m, values = mt_grid(ds, v), lo = 0, hi = if (hi > 0) hi else 1, max = max(v))
  })
  list(width = ds$width, height = ds$height, pixel_size = ds$pixel_size, layers = layers)
}
# ---- end

# ---- fn: mt_tic_image ----
# Total ion current image (same shape as mt_ion_image, one layer with mz = NULL),
# e.g. for the H&E registration of step 02.
mt_tic_image <- function(ds, upper = 0.99) {
  v <- ds$tic
  nz <- v[v > 0]
  hi <- if (length(nz)) as.numeric(stats::quantile(nz, upper, names = FALSE)) else 1
  list(width = ds$width, height = ds$height, pixel_size = ds$pixel_size,
       layers = list(list(mz = NULL, values = mt_grid(ds, v), lo = 0, hi = if (hi > 0) hi else 1, max = max(v))))
}
# ---- end

# ---- fn: mt_mean_spectrum ----
# Mean of the aligned peak matrix over all pixels or over the given grid cells,
# returned as stick spectrum plus the strongest peaks.
mt_mean_spectrum <- function(ds, cells = NULL, n_peaks = 200) {
  cols <- if (is.null(cells)) seq_along(ds$cell) else which(ds$cell %in% cells)
  mu <- if (length(cols)) rowMeans(ds$peaks$M[, cols, drop = FALSE]) else numeric(length(ds$peaks$mz))
  o <- order(mu, decreasing = TRUE)[seq_len(min(n_peaks, sum(mu > 0)))]
  list(mz = ds$peaks$mz, intensity = as.numeric(mu), n_pixels = length(cols),
       peaks = data.frame(mz = ds$peaks$mz[o], intensity = mu[o]))
}
# ---- end

# ---- fn: mt_segment ----
# Spatial segmentation with Cardinal (spatialKMeans or spatialShrunkenCentroids) on the
# n_features most variable peaks, plus a UMAP of the same pixels (uwot).
mt_segment <- function(ds, method = c("kmeans", "ssc"), k = 4, seed = 1, r = 1, s = 3,
                       n_features = 300, umap_max = 6000) {
  method <- match.arg(method)
  suppressPackageStartupMessages(library(Cardinal))
  # Cardinal's C code needs doubles for r and s (JSON gives integers).
  k <- as.integer(k); r <- as.numeric(r); s <- as.numeric(s); seed <- as.integer(seed)
  L <- log1p(ds$peaks$M)
  top <- sort(order(apply(L, 1, stats::var), decreasing = TRUE)[seq_len(min(n_features, nrow(L)))])
  co <- data.frame(x = ds$cell %% ds$width + 1L, y = ds$cell %/% ds$width + 1L)
  ex <- MSImagingExperiment(spectraData = SpectraArrays(list(intensity = ds$peaks$M[top, , drop = FALSE])),
                            featureData = MassDataFrame(mz = ds$peaks$mz[top]),
                            pixelData = PositionDataFrame(coord = co))
  set.seed(seed)
  fit <- if (method == "kmeans") spatialKMeans(ex, r = r, k = k) else spatialShrunkenCentroids(ex, r = r, k = k, s = s)
  cls <- as.integer(if (method == "kmeans") fit$cluster else fit$class)
  um <- NULL
  if (requireNamespace("uwot", quietly = TRUE) && length(cls) >= 10) {
    set.seed(seed)
    keep <- if (length(cls) > umap_max) sort(sample.int(length(cls), umap_max)) else seq_along(cls)
    emb <- uwot::umap(t(L[top, keep, drop = FALSE]), n_neighbors = min(15L, length(keep) - 1L), pca = min(20, length(top) - 1, length(keep) - 1),
                      fast_sgd = TRUE, n_threads = 4, seed = seed)
    um <- data.frame(x = emb[, 1], y = emb[, 2], c = cls[keep] - 1L, cell = ds$cell[keep])
  }
  list(width = ds$width, height = ds$height, pixel_size = ds$pixel_size, method = method, k = k,
       classes = mt_grid(ds, cls - 1L), sizes = as.integer(tabulate(cls, nbins = k)),
       n_features = length(top), umap = um,
       cells = lapply(seq_len(k), function(i) ds$cell[cls == i]))
}
# ---- end

# ---- fn: mt_roi_stats ----
# Pixel count, mean spectrum and intensity statistics of one m/z for each ROI.
mt_roi_stats <- function(ds, rois, mz = NULL, tol = 10, unit = "ppm", normalize = "none") {
  ion <- if (!is.null(mz)) mt_ion(ds, mz, tol, unit, normalize) else NULL
  lapply(rois, function(r) {
    cols <- which(ds$cell %in% r$cells)
    sp <- mt_mean_spectrum(ds, r$cells, n_peaks = 20)
    st <- if (!is.null(ion) && length(cols)) {
      v <- ion[cols]
      list(mean = mean(v), median = stats::median(v), sd = if (length(v) > 1) stats::sd(v) else 0)
    } else NULL
    list(name = r$name, n_pixels = length(cols), spectrum = list(mz = sp$mz, intensity = sp$intensity),
         top_peaks = sp$peaks, stats = st)
  })
}
# ---- end

# ---- fn: mt_diff ----
# Per-peak comparison of group B against group A (log2FC = log2(mean B / mean A)),
# Wilcoxon rank-sum or Welch t-test, Benjamini-Hochberg adjusted p values.
mt_diff <- function(ds, cells_a, cells_b, method = c("wilcoxon", "t"), fc = 1, padj = 0.05, top_n = 30,
                    heat_cols = 150, seed = 1) {
  method <- match.arg(method)
  ia <- which(ds$cell %in% cells_a); ib <- which(ds$cell %in% cells_b)
  if (length(ia) < 3 || length(ib) < 3) stop("Each group needs at least 3 pixels.")
  M <- ds$peaks$M
  A <- M[, ia, drop = FALSE]; B <- M[, ib, drop = FALSE]
  ma <- rowMeans(A); mb <- rowMeans(B)
  eps <- max(1e-12, 1e-3 * stats::median(c(ma, mb)[c(ma, mb) > 0]))
  lfc <- log2((mb + eps) / (ma + eps))
  p <- if (method == "t") {
    va <- apply(A, 1, stats::var); vb <- apply(B, 1, stats::var)
    se <- sqrt(va / ncol(A) + vb / ncol(B))
    tt <- (mb - ma) / se
    df <- se^4 / ((va / ncol(A))^2 / (ncol(A) - 1) + (vb / ncol(B))^2 / (ncol(B) - 1))
    pv <- 2 * stats::pt(-abs(tt), df)
    pv[!is.finite(pv)] <- 1
    pv
  } else {
    vapply(seq_len(nrow(M)), function(i) suppressWarnings(stats::wilcox.test(B[i, ], A[i, ], exact = FALSE)$p.value), numeric(1))
  }
  p[is.na(p)] <- 1
  q <- stats::p.adjust(p, "BH")
  dir <- ifelse(q < padj & lfc >= fc, "up", ifelse(q < padj & lfc <= -fc, "down", "ns"))
  tab <- data.frame(mz = ds$peaks$mz, log2fc = lfc, p = p, padj = q, mean_a = ma, mean_b = mb, direction = dir)
  sig <- order(q, -abs(lfc))[seq_len(min(top_n, nrow(tab)))]
  set.seed(seed)
  sa <- if (length(ia) > heat_cols) sort(sample(ia, heat_cols)) else ia
  sb <- if (length(ib) > heat_cols) sort(sample(ib, heat_cols)) else ib
  H <- log1p(M[sig, c(sa, sb), drop = FALSE])
  Z <- t(scale(t(H))); Z[!is.finite(Z)] <- 0
  list(table = tab, n_a = length(ia), n_b = length(ib), method = method,
       heat = list(mz = ds$peaks$mz[sig], matrix = unname(Z), n_a = length(sa), n_b = length(sb)))
}
# ---- end

# ---- fn: mt_group_values ----
# Five-number summary (and a sample of values) of one m/z in each group of cells.
mt_group_values <- function(ds, mz, groups, tol = 10, unit = "ppm", normalize = "none", n_points = 300, seed = 1) {
  ion <- mt_ion(ds, mz, tol, unit, normalize)
  set.seed(seed)
  lapply(groups, function(g) {
    v <- ion[ds$cell %in% g$cells]
    q <- if (length(v)) as.numeric(stats::quantile(v, c(0, 0.25, 0.5, 0.75, 1), names = FALSE)) else rep(NA_real_, 5)
    list(name = g$name, stats = list(min = q[1], q1 = q[2], median = q[3], q3 = q[4], max = q[5], n = length(v)),
         points = if (length(v) > n_points) sample(v, n_points) else v)
  })
}
# ---- end
