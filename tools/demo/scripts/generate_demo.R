# SpatialMetabo demo data (SIMULATED, deterministic).
#
#   Rscript tools/demo/scripts/generate_demo.R <reference root>
#
# Writes tools/demo/workflow/kidney_neg and kidney_pos:
#   kidney_<mode>.imzML + .ibd   continuous, centroided imzML with the polarity cvParam
#   labels.tsv                   x, y, region (cortex / medulla / VESSEL)
#   compounds.tsv                the simulated compounds (the "answer key")
#
# A kidney-like section on a 110 x 80 grid: outer cortex, inner medulla with
# radial rays, five vessels, no pixels outside the tissue. Three chemical
# classes with their own anatomy, so step 06 finds distinct modules:
#   lipids                     cortex, strongest at the outer rim
#   organic acids              medulla, strongest near the hilum
#   organoheterocyclic cpds    half cortex, half medulla, plus vessel walls
# Every regulated feature sits on the [M-H]- (negative) or [M+H]+ (positive)
# m/z of a real HMDB compound that has a vector in the reference vector
# library, so candidate scoring and embedding work; 16 noise m/z have no
# library ion within 50 ppm. Intensities and regions are invented.
#
# Needs: the msidataset reference pack (MS1 library + vector library) and Cardinal 3.
# Same algorithm as the former tools/msidataset/demo_negative/make_demo_negative.R
# (2026-12-08, removed 2026-12-09), extended to positive mode and to imzML output.

suppressPackageStartupMessages(library(Cardinal))
setCardinalVerbose(FALSE)

args <- commandArgs(trailingOnly = TRUE)
ref <- if (length(args)) args[[1]] else Sys.getenv("MSIDATASET_REFERENCE_ROOT")
stopifnot(nzchar(ref), dir.exists(ref))
here <- local({
  f <- sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE))
  if (length(f)) dirname(normalizePath(f)) else getwd()
})
demo_root <- dirname(here)

ms1_all <- readRDS(file.path(ref, "ms1_library/derived_library/msi_database_ms1_flat_v2.rds"))
ids <- utils::read.delim(file.path(ref, "vector_library/ids.tsv"), quote = "", comment.char = "",
                         stringsAsFactors = FALSE)
ids$super <- vapply(strsplit(ids$taxonomy_path, " > ", fixed = TRUE),
                    function(p) if (length(p) >= 2) p[[2]] else NA_character_, "")

make_set <- function(mode, seed, name) {
  adduct <- if (mode == "positive") "[M+H]+" else "[M-H]-"
  set.seed(seed)
  ms1 <- ms1_all[ms1_all$Adduct == adduct & ms1_all$Ion.Mode == mode, c("HMDB.ID", "Compound.Name", "theoretical_mz")]
  lib <- merge(ms1, ids[, c("HMDB_ID", "super")], by.x = "HMDB.ID", by.y = "HMDB_ID")
  lib <- lib[!is.na(lib$super) & lib$theoretical_mz > 150 & lib$theoretical_mz < 900, ]
  # m/z values unambiguous within +/-25 ppm of every other library ion of this adduct
  all_mz <- sort(ms1$theoretical_mz)
  isolated <- vapply(lib$theoretical_mz, function(m) sum(abs(all_mz - m) / m * 1e6 <= 25) == 1L, logical(1))
  lib <- lib[isolated, ]

  classes <- c("Lipids and lipid-like molecules", "Organic acids and derivatives", "Organoheterocyclic compounds")
  per_class <- 24L
  pick <- do.call(rbind, lapply(classes, function(cl) {
    d <- lib[lib$super == cl, ]
    d <- d[order(d$HMDB.ID), ]
    d <- d[!duplicated(round(d$theoretical_mz, 2)), ]
    d[sort(sample.int(nrow(d), per_class)), ]
  }))
  stopifnot(nrow(pick) == per_class * length(classes))
  noise_mz <- numeric()
  while (length(noise_mz) < 16L) {
    m <- round(stats::runif(1, 160, 880), 4)
    if (all(abs(all_mz - m) / m * 1e6 > 50)) noise_mz <- c(noise_mz, m)
  }

  nx <- 110L; ny <- 80L
  grid <- expand.grid(x = seq_len(nx), y = seq_len(ny))
  cx <- 55; cy <- 40
  u <- (grid$x - cx) / 50; v <- (grid$y - cy) / 36
  r <- sqrt(u^2 + v^2)
  theta <- atan2(v, u)
  hilum <- (grid$x - 103)^2 / 18^2 + (grid$y - cy)^2 / 11^2 < 1
  tissue <- r <= 1 & !hilum
  edge <- 0.58 + 0.16 * pmax(0, cos(7 * theta))
  region <- ifelse(r < edge, "medulla", "cortex")
  vessels <- rbind(c(40, 28), c(62, 52), c(30, 50), c(75, 30), c(50, 40))
  vessel <- Reduce(`|`, lapply(seq_len(nrow(vessels)), function(i)
    (grid$x - vessels[i, 1])^2 + (grid$y - vessels[i, 2])^2 <= 5))
  region[vessel] <- "VESSEL"
  grid <- grid[tissue, ]; region <- region[tissue]; r <- r[tissue]; vessel <- vessel[tissue]
  n <- nrow(grid)

  mz <- c(round(pick$theoretical_mz, 4), noise_mz)
  nf <- length(mz)
  base <- matrix(stats::rgamma(n * nf, shape = 12, rate = 12 / 400), n, nf)
  smooth <- function(f) 1 + 0.25 * f
  rim <- pmin(1, pmax(0, (r - 0.45) / 0.55))
  dist_hilum <- sqrt((grid$x - 100)^2 + (grid$y - cy)^2)
  near_hilum <- exp(-dist_hilum / 35)
  ves_ring <- Reduce(`+`, lapply(seq_len(nrow(vessels)), function(i) {
    d <- sqrt((grid$x - vessels[i, 1])^2 + (grid$y - vessels[i, 2])^2)
    exp(-((d - 3.2) / 1.6)^2)
  }))
  is_cortex <- region == "cortex"; is_medulla <- region == "medulla"
  for (k in seq_along(classes)) {
    cols <- (k - 1L) * per_class + seq_len(per_class)
    for (j in seq_along(cols)) {
      w <- stats::runif(1, 0.8, 1.2)
      f <- switch(k,
        ifelse(is_cortex, 2.4, 1) * (0.7 + 0.8 * rim),
        ifelse(is_medulla, 2.6, 1) * (0.6 + 1.2 * near_hilum),
        if (j %% 2) ifelse(is_cortex, 2.2, 1) * (1 + 1.5 * ves_ring)
        else ifelse(is_medulla, 2.2, 1) * (1 + 1.5 * ves_ring))
      base[, cols[j]] <- base[, cols[j]] * f^w * smooth(stats::rnorm(1))
    }
  }
  base[vessel, ] <- base[vessel, ] * 0.25
  inten <- round(base, 1)

  out <- file.path(demo_root, "workflow", name)
  dir.create(out, recursive = TRUE, showWarnings = FALSE)
  o <- order(mz)
  x <- MSImagingExperiment(
    spectraData = SpectraArrays(list(intensity = t(inten[, o, drop = FALSE]))),
    featureData = MassDataFrame(mz = mz[o]),
    pixelData = PositionDataFrame(coord = data.frame(x = grid$x, y = grid$y)))
  centroided(x) <- TRUE
  stem <- file.path(out, name)
  if (!isTRUE(writeImzML(x, stem, bundle = FALSE))) stop("writing imzML failed: ", name)
  unlink(paste0(stem, ".log"))
  # Polarity (MS:1000129 negative scan / MS:1000130 positive scan) in the spectrum param group.
  imz <- paste0(stem, ".imzML")
  xml <- readLines(imz, warn = FALSE)
  term <- if (mode == "negative") '<cvParam cvRef="MS" accession="MS:1000129" name="negative scan" value=""/>' else
    '<cvParam cvRef="MS" accession="MS:1000130" name="positive scan" value=""/>'
  i <- grep('accession="MS:1000579"', xml)[1]
  if (!is.na(i)) xml <- append(xml, paste0(sub("<.*$", "", xml[i]), term), after = i)
  writeLines(xml, imz)

  utils::write.table(data.frame(x = grid$x, y = grid$y, region = region), file.path(out, "labels.tsv"),
                     sep = "\t", row.names = FALSE, quote = FALSE)
  utils::write.table(data.frame(mz = mz, HMDB_ID = c(pick$HMDB.ID, rep(NA, length(noise_mz))),
                                name = c(pick$Compound.Name, rep("noise", length(noise_mz))),
                                super_class = c(pick$super, rep(NA, length(noise_mz))),
                                adduct = c(rep(adduct, nrow(pick)), rep(NA, length(noise_mz)))),
                     file.path(out, "compounds.tsv"), sep = "\t", row.names = FALSE, quote = FALSE, na = "")
  cat(sprintf("%s: %d pixels x %d m/z (m/z %.2f-%.2f) -> %s\n", name, n, nf, min(mz), max(mz), imz))
  print(table(region))
}

make_set("negative", 20261208L, "kidney_neg")
make_set("positive", 20261209L, "kidney_pos")
