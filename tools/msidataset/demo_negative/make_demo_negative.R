# Negative-ion DEMO data shipped with MSI2Function (deterministic, SIMULATED).
#   Rscript make_demo_negative.R <reference root>
# Writes pixels.csv / mz.tsv / labels.tsv / compounds.tsv next to this script.
#
# A kidney-like section on a 110 x 80 grid: outer cortex, inner medulla with
# radial rays, a few vessels, background outside the tissue (no pixels).
# Three chemical classes, each with its own anatomy, so modules in step 06
# have distinct spatial maps:
#   lipids            - cortex, strongest at the outer rim
#   organic acids     - medulla, strongest near the hilum
#   organoheterocycl. - half follow the cortex, half the medulla, plus vessel walls
# As in ../example_full, every DE feature
# here sits on the [M-H]- m/z of a real HMDB compound that has a vector in the
# reference vector library, so MFC finds candidates, embed_features() embeds
# them, and select_k() gets >= 23 vectors. Compounds come from three chemical
# super classes so the embedding has structure to cluster.
# The data are SIMULATED: intensities, regions and the DE pattern are invented.
args <- commandArgs(trailingOnly = TRUE)
ref <- if (length(args)) args[[1]] else Sys.getenv("MSIDATASET_REFERENCE_ROOT")
stopifnot(nzchar(ref), dir.exists(ref))
here <- local({
  f <- sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE))
  if (length(f)) dirname(normalizePath(f)) else getwd()
})
mode <- "negative"
adduct <- if (mode == "positive") "[M+H]+" else "[M-H]-"
set.seed(20261208)

ms1 <- readRDS(file.path(ref, "ms1_library/derived_library/msi_database_ms1_flat_v2.rds"))
ms1 <- ms1[ms1$Adduct == adduct & ms1$Ion.Mode == mode, c("HMDB.ID", "Compound.Name", "theoretical_mz")]
ids <- utils::read.delim(file.path(ref, "vector_library/ids.tsv"), quote = "", comment.char = "",
                         stringsAsFactors = FALSE)
ids$super <- vapply(strsplit(ids$taxonomy_path, " > ", fixed = TRUE),
                    function(p) if (length(p) >= 2) p[[2]] else NA_character_, "")
lib <- merge(ms1, ids[, c("HMDB_ID", "super")], by.x = "HMDB.ID", by.y = "HMDB_ID")
lib <- lib[!is.na(lib$super) & lib$theoretical_mz > 150 & lib$theoretical_mz < 900, ]

# Keep m/z values that are unambiguous within +/-25 ppm of every other library ion of the chosen adduct.
all_mz <- sort(ms1$theoretical_mz)
isolated <- vapply(lib$theoretical_mz, function(m) {
  sum(abs(all_mz - m) / m * 1e6 <= 25) == 1L
}, logical(1))
lib <- lib[isolated, ]

classes <- c("Lipids and lipid-like molecules", "Organic acids and derivatives",
             "Organoheterocyclic compounds")
per_class <- 24L
pick <- do.call(rbind, lapply(classes, function(cl) {
  d <- lib[lib$super == cl, ]
  d <- d[order(d$HMDB.ID), ]
  d <- d[!duplicated(round(d$theoretical_mz, 2)), ]
  d[sort(sample.int(nrow(d), per_class)), ]
}))
stopifnot(nrow(pick) == per_class * length(classes))

# Noise features: m/z values with no library ion of the chosen adduct within 50 ppm.
noise_mz <- numeric()
while (length(noise_mz) < 16L) {
  m <- round(stats::runif(1, 160, 880), 4)
  if (all(abs(all_mz - m) / m * 1e6 > 50)) noise_mz <- c(noise_mz, m)
}

nx <- 110L; ny <- 80L
grid <- expand.grid(x = seq_len(nx), y = seq_len(ny))
# Bean-shaped section: an ellipse with a notch (the hilum) on the right.
cx <- 55; cy <- 40
u <- (grid$x - cx) / 50; v <- (grid$y - cy) / 36
r <- sqrt(u^2 + v^2)
theta <- atan2(v, u)
hilum <- (grid$x - 103)^2 / 18^2 + (grid$y - cy)^2 / 11^2 < 1
tissue <- r <= 1 & !hilum
# Medulla: inner zone with 7 radial rays reaching into the cortex.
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
rim <- pmin(1, pmax(0, (r - 0.45) / 0.55))            # 0 inside -> 1 at the rim
core <- 1 - rim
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
      ifelse(is_cortex, 2.4, 1) * (0.7 + 0.8 * rim),                       # lipids
      ifelse(is_medulla, 2.6, 1) * (0.6 + 1.2 * near_hilum),                # organic acids
      if (j %% 2) ifelse(is_cortex, 2.2, 1) * (1 + 1.5 * ves_ring)          # heterocycles
      else ifelse(is_medulla, 2.2, 1) * (1 + 1.5 * ves_ring))
    base[, cols[j]] <- base[, cols[j]] * f^w * smooth(stats::rnorm(1))
  }
}
base[vessel, ] <- base[vessel, ] * 0.25
inten <- round(base, 1)
tic <- round(rowSums(inten) + stats::rgamma(n, shape = 50, rate = 50 / 2000), 1)

utils::write.table(cbind(grid$x, grid$y, tic, inten), file.path(here, "pixels.csv"),
                   sep = ",", row.names = FALSE, col.names = FALSE)
utils::write.table(data.frame(mz = mz), file.path(here, "mz.tsv"), sep = "	",
                   row.names = FALSE, quote = FALSE)
utils::write.table(data.frame(x = grid$x, y = grid$y, region = region), file.path(here, "labels.tsv"),
                   sep = "	", row.names = FALSE, quote = FALSE)
utils::write.table(data.frame(column = seq_len(nf), mz = mz,
                              HMDB_ID = c(pick$HMDB.ID, rep(NA, length(noise_mz))),
                              name = c(pick$Compound.Name, rep("noise", length(noise_mz))),
                              super_class = c(pick$super, rep(NA, length(noise_mz)))),
                   file.path(here, "compounds.tsv"), sep = "	", row.names = FALSE, quote = FALSE)
cat(nf, "features (", nrow(pick), "library compounds +", length(noise_mz), "noise ),", n, "pixels
")
print(table(region))
