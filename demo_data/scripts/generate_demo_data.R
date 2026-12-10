# SpatialMetabo test data (SIMULATED, deterministic).
#
#   Rscript demo_data/scripts/generate_demo_data.R <reference root>
#
# Rebuilds the three data folders next to this script's parent:
#   demo_data_neg/    Workflow, negative ion: kidney_neg.imzML + .ibd, labels.tsv, compounds.tsv
#   demo_data_pos/    Workflow, positive ion: kidney_pos.imzML + .ibd, labels.tsv, compounds.tsv
#   demo_data_tools/  Tools, small and self-contained: kidney_tools.imzML + .ibd,
#                     rois_example.json, tool_defaults.json, mass_examples.json, compounds.tsv
# expected/ in the two Workflow folders is written by run_demo_pipeline.py --write-expected.
#
# A kidney-like section: outer cortex, inner medulla with radial rays, five
# vessels, no pixels outside the tissue. Three chemical classes with their own
# anatomy, so step 06 finds distinct modules:
#   lipids                     cortex, strongest at the outer rim
#   organic acids              medulla, strongest near the hilum
#   organoheterocyclic cpds    half cortex, half medulla, plus vessel walls
# Every regulated feature sits on the [M-H]- (negative) or [M+H]+ (positive)
# m/z of a real HMDB compound that has a vector in the reference vector
# library, so candidate scoring and embedding work; noise m/z have no library
# ion within 50 ppm. Intensities and regions are invented.
#
# imzML: continuous, centroided, with the polarity cvParam (MS:1000129 negative
# scan / MS:1000130 positive scan), which the app reads to set the ion mode.
# Needs: the msidataset reference pack (MS1 library + vector library) and Cardinal 3.

suppressPackageStartupMessages(library(Cardinal))
setCardinalVerbose(FALSE)

args <- commandArgs(trailingOnly = TRUE)
ref <- if (length(args)) args[[1]] else Sys.getenv("MSIDATASET_REFERENCE_ROOT")
stopifnot(nzchar(ref), dir.exists(ref))
here <- local({
  f <- sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE))
  if (length(f)) dirname(normalizePath(f)) else getwd()
})
root <- dirname(here)

ms1_all <- readRDS(file.path(ref, "ms1_library/derived_library/msi_database_ms1_flat_v2.rds"))
ids <- utils::read.delim(file.path(ref, "vector_library/ids.tsv"), quote = "", comment.char = "",
                         stringsAsFactors = FALSE)
ids$super <- vapply(strsplit(ids$taxonomy_path, " > ", fixed = TRUE),
                    function(p) if (length(p) >= 2) p[[2]] else NA_character_, "")
classes <- c("Lipids and lipid-like molecules", "Organic acids and derivatives", "Organoheterocyclic compounds")

# Kidney geometry on an nx x ny grid (all positions are fractions of the grid;
# vessel size is in pixels so small grids still have visible vessels).
kidney <- function(nx, ny) {
  grid <- expand.grid(x = seq_len(nx), y = seq_len(ny))
  cx <- nx / 2; cy <- ny / 2
  u <- (grid$x - cx) / (0.4545 * nx); v <- (grid$y - cy) / (0.45 * ny)
  r <- sqrt(u^2 + v^2)
  theta <- atan2(v, u)
  hilum <- (grid$x - 0.936 * nx)^2 / (0.1636 * nx)^2 + (grid$y - cy)^2 / (0.1375 * ny)^2 < 1
  tissue <- r <= 1 & !hilum
  edge <- 0.58 + 0.16 * pmax(0, cos(7 * theta))
  region <- ifelse(r < edge, "medulla", "cortex")
  vessels <- cbind(c(40, 62, 30, 75, 50) / 110 * nx, c(28, 52, 50, 30, 40) / 80 * ny)
  vessel <- Reduce(`|`, lapply(seq_len(nrow(vessels)), function(i)
    (grid$x - vessels[i, 1])^2 + (grid$y - vessels[i, 2])^2 <= 5))
  region[vessel] <- "VESSEL"
  keep <- tissue
  ves_ring <- Reduce(`+`, lapply(seq_len(nrow(vessels)), function(i) {
    d <- sqrt((grid$x - vessels[i, 1])^2 + (grid$y - vessels[i, 2])^2)
    exp(-((d - 3.2) / 1.6)^2)
  }))
  list(x = grid$x[keep], y = grid$y[keep], region = region[keep], r = r[keep], vessel = vessel[keep],
       ves_ring = ves_ring[keep],
       near_hilum = exp(-sqrt((grid$x[keep] - 0.909 * nx)^2 + (grid$y[keep] - cy)^2) / (0.318 * nx)))
}

make_set <- function(mode, seed, folder, stem, nx, ny, per_class, n_noise) {
  adduct <- if (mode == "positive") "[M+H]+" else "[M-H]-"
  set.seed(seed)
  ms1 <- ms1_all[ms1_all$Adduct == adduct & ms1_all$Ion.Mode == mode, c("HMDB.ID", "Compound.Name", "theoretical_mz")]
  lib <- merge(ms1, ids[, c("HMDB_ID", "super")], by.x = "HMDB.ID", by.y = "HMDB_ID")
  lib <- lib[!is.na(lib$super) & lib$theoretical_mz > 150 & lib$theoretical_mz < 900, ]
  # m/z values unambiguous within +/-25 ppm of every other library ion of this adduct
  all_mz <- sort(ms1$theoretical_mz)
  isolated <- vapply(lib$theoretical_mz, function(m) sum(abs(all_mz - m) / m * 1e6 <= 25) == 1L, logical(1))
  lib <- lib[isolated, ]
  pick <- do.call(rbind, lapply(classes, function(cl) {
    d <- lib[lib$super == cl, ]
    d <- d[order(d$HMDB.ID), ]
    d <- d[!duplicated(round(d$theoretical_mz, 2)), ]
    d[sort(sample.int(nrow(d), per_class)), ]
  }))
  stopifnot(nrow(pick) == per_class * length(classes))
  noise_mz <- numeric()
  while (length(noise_mz) < n_noise) {
    m <- round(stats::runif(1, 160, 880), 4)
    if (all(abs(all_mz - m) / m * 1e6 > 50)) noise_mz <- c(noise_mz, m)
  }

  k <- kidney(nx, ny)
  n <- length(k$x)
  mz <- c(round(pick$theoretical_mz, 4), noise_mz)
  nf <- length(mz)
  base <- matrix(stats::rgamma(n * nf, shape = 12, rate = 12 / 400), n, nf)
  rim <- pmin(1, pmax(0, (k$r - 0.45) / 0.55))
  is_cortex <- k$region == "cortex"; is_medulla <- k$region == "medulla"
  for (ci in seq_along(classes)) {
    cols <- (ci - 1L) * per_class + seq_len(per_class)
    for (j in seq_along(cols)) {
      w <- stats::runif(1, 0.8, 1.2)
      f <- switch(ci,
        ifelse(is_cortex, 2.4, 1) * (0.7 + 0.8 * rim),
        ifelse(is_medulla, 2.6, 1) * (0.6 + 1.2 * k$near_hilum),
        if (j %% 2) ifelse(is_cortex, 2.2, 1) * (1 + 1.5 * k$ves_ring)
        else ifelse(is_medulla, 2.2, 1) * (1 + 1.5 * k$ves_ring))
      base[, cols[j]] <- base[, cols[j]] * f^w * (1 + 0.25 * stats::rnorm(1))
    }
  }
  base[k$vessel, ] <- base[k$vessel, ] * 0.25
  inten <- round(base, 1)

  out <- file.path(root, folder)
  dir.create(out, recursive = TRUE, showWarnings = FALSE)
  o <- order(mz)
  x <- MSImagingExperiment(
    spectraData = SpectraArrays(list(intensity = t(inten[, o, drop = FALSE]))),
    featureData = MassDataFrame(mz = mz[o]),
    pixelData = PositionDataFrame(coord = data.frame(x = k$x, y = k$y)))
  centroided(x) <- TRUE
  path <- file.path(out, stem)
  if (!isTRUE(writeImzML(x, path, bundle = FALSE))) stop("writing imzML failed: ", stem)
  unlink(paste0(path, ".log"))
  imz <- paste0(path, ".imzML")
  xml <- readLines(imz, warn = FALSE)
  term <- if (mode == "negative") '<cvParam cvRef="MS" accession="MS:1000129" name="negative scan" value=""/>' else
    '<cvParam cvRef="MS" accession="MS:1000130" name="positive scan" value=""/>'
  i <- grep('accession="MS:1000579"', xml)[1]
  if (!is.na(i)) xml <- append(xml, paste0(sub("<.*$", "", xml[i]), term), after = i)
  writeLines(xml, imz)

  utils::write.table(data.frame(mz = mz, HMDB_ID = c(pick$HMDB.ID, rep(NA, n_noise)),
                                name = c(pick$Compound.Name, rep("noise", n_noise)),
                                super_class = c(pick$super, rep(NA, n_noise)),
                                adduct = c(rep(adduct, nrow(pick)), rep(NA, n_noise))),
                     file.path(out, "compounds.tsv"), sep = "\t", row.names = FALSE, quote = FALSE, na = "")
  cat(sprintf("%s: %d pixels x %d m/z (m/z %.2f-%.2f), %s, %.1f MB\n", stem, n, nf, min(mz), max(mz), mode,
              (file.size(imz) + file.size(paste0(path, ".ibd"))) / 1e6))
  print(table(k$region))
  list(out = out, k = k, mz = mz, inten = inten, pick = pick)
}

write_json <- function(x, file) {
  writeLines(jsonlite::toJSON(x, auto_unbox = TRUE, pretty = TRUE, digits = NA), file, useBytes = TRUE)
}

# ---- Workflow sets (all six steps; 72 planted compounds + 16 noise m/z each)
for (s in list(list("negative", 20261208L, "demo_data_neg", "kidney_neg"),
               list("positive", 20261209L, "demo_data_pos", "kidney_pos"))) {
  r <- make_set(s[[1]], s[[2]], s[[3]], s[[4]], nx = 96L, ny = 70L, per_class = 24L, n_noise = 16L)
  utils::write.table(data.frame(x = r$k$x, y = r$k$y, region = r$k$region), file.path(r$out, "labels.tsv"),
                     sep = "\t", row.names = FALSE, quote = FALSE)
}

# ---- Tools set (small, negative ion) with its presets
r <- make_set("negative", 20261210L, "demo_data_tools", "kidney_tools", nx = 64L, ny = 46L, per_class = 10L, n_noise = 6L)
k <- r$k
xmin <- min(k$x); ymin <- min(k$y)
W <- max(k$x) - xmin + 1L; H <- max(k$y) - ymin + 1L
reg <- matrix(NA_character_, W, H)
reg[cbind(k$x - xmin + 1L, k$y - ymin + 1L)] <- k$region
# Top-left grid cell of a size x size block entirely in `region`, nearest to `prefer`.
pure_square <- function(region, size, prefer) {
  best <- NULL
  for (gy in 0:(H - size)) for (gx in 0:(W - size)) {
    blk <- reg[gx + seq_len(size), gy + seq_len(size)]
    if (all(!is.na(blk) & blk == region)) {
      d <- (gx + size / 2 - prefer[1])^2 + (gy + size / 2 - prefer[2])^2
      if (is.null(best) || d < best[1]) best <- c(d, gx, gy)
    }
  }
  stopifnot(!is.null(best))
  best[2:3]
}
rect <- function(g, size) list(c(g[1], g[2]), c(g[1] + size, g[2]), c(g[1] + size, g[2] + size), c(g[1], g[2] + size))
cxg <- 32 - xmin; cyg <- 23 - ymin
cort <- pure_square("cortex", 7L, c(cxg - 25, cyg))
med <- pure_square("medulla", 7L, c(cxg, cyg))
ves <- pure_square("VESSEL", 2L, c(40 / 110 * 64 - xmin, 28 / 80 * 46 - ymin))
rois <- list(
  list(id = "demo-cortex", name = "Cortex", color = "#E69F00", shape = list(kind = "rect", points = rect(cort, 7L))),
  list(id = "demo-medulla", name = "Medulla", color = "#56B4E9", shape = list(kind = "rect", points = rect(med, 7L))),
  list(id = "demo-vessel", name = "Vessel", color = "#009E73", shape = list(kind = "rect", points = rect(ves, 2L))))
write_json(list(dataset = "kidney_tools",
                grid = list(width = W, height = H, xmin = xmin, ymin = ymin,
                            note = "points are grid coordinates: x - xmin, y - ymin; pixel (i, j) covers [i, i+1) x [j, j+1)"),
                rois = rois, groups = list(a = "Cortex", b = "Medulla")),
           file.path(r$out, "rois_example.json"))
# Ion image preset: the planted compound with the largest cortex / medulla difference.
planted <- seq_len(nrow(r$pick))
lfc <- vapply(planted, function(j) log2(mean(r$inten[k$region == "medulla", j]) / mean(r$inten[k$region == "cortex", j])), 0)
top <- planted[which.max(abs(lfc))]
write_json(list(dataset = "kidney_tools",
                ion_image = list(mz = r$mz[top], compound = r$pick$Compound.Name[top], log2fc_medulla_vs_cortex = round(lfc[top], 3),
                                 higher_in = if (lfc[top] > 0) "medulla" else "cortex",
                                 tol = 10, unit = "ppm", normalize = "tic", cmap = "viridis"),
                segmentation = list(method = "kmeans", k = 3L, r = 1L, seed = 1L),
                differential = list(method = "wilcoxon", fc = 1, padj = 0.05)),
           file.path(r$out, "tool_defaults.json"))
# Mass calculator: well-known metabolites (monoisotopic values checked with the app's calculator).
write_json(list(formula = "C6H12O6", formula_name = "Glucose", ion_mode = "negative",
                observed_mz = 179.0560, theoretical_mz = 179.056112, observed_note = "[M-H]- of glucose",
                examples = list(list(name = "Glucose", formula = "C6H12O6"), list(name = "Palmitic acid", formula = "C16H32O2"),
                                list(name = "Taurine", formula = "C2H7NO3S"), list(name = "Glutamic acid", formula = "C5H9NO4"))),
           file.path(r$out, "mass_examples.json"))
cat(sprintf("tools presets: grid %d x %d, ion m/z %.4f (%s, log2FC %.2f)\n", W, H, r$mz[top], r$pick$Compound.Name[top], lfc[top]))
