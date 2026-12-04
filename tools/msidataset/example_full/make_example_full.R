# Simulated MSI data that runs all six MSI2Function steps (deterministic).
#   Rscript make_example_full.R <reference root> [negative|positive]
# Writes pixels.csv / mz.tsv / labels.tsv / compounds.tsv next to this script
# (negative, [M-H]-) or into ./positive/ (positive, [M+H]+).
#
# Unlike ../example (24 made-up m/z values, stops at step 06), every DE feature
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
mode <- if (length(args) >= 2) match.arg(args[[2]], c("negative", "positive")) else "negative"
adduct <- if (mode == "positive") "[M+H]+" else "[M-H]-"
if (mode == "positive") { here <- file.path(here, "positive"); dir.create(here, showWarnings = FALSE) }
set.seed(20261203)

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

nx <- 80L; ny <- 60L
grid <- expand.grid(x = seq_len(nx), y = seq_len(ny))
# 2-pixel stripes keep >= 30 pixels of both regions in every 20 x 20 tile.
region <- ifelse((grid$x %/% 2L) %% 2L == 0L, "cortex", "medulla")
region[(grid$x - 40)^2 + (grid$y - 30)^2 <= 36] <- "VESSEL"
n <- nrow(grid)

mz <- c(round(pick$theoretical_mz, 4), noise_mz)
nf <- length(mz)
base <- matrix(stats::rgamma(n * nf, shape = 20, rate = 20 / 400), n, nf)
# One smooth spatial pattern per class so features of a class co-localise.
pattern <- list(1 + 0.6 * sin(grid$x / 9) * cos(grid$y / 11),
                1 + 0.6 * cos(grid$x / 7 + grid$y / 13),
                1 + 0.6 * sin((grid$x + grid$y) / 10))
for (k in seq_along(classes)) {
  cols <- (k - 1L) * per_class + seq_len(per_class)
  up_medulla <- cols[seq(1, per_class, by = 2)]
  up_cortex  <- cols[seq(2, per_class, by = 2)]
  base[, cols] <- base[, cols] * pattern[[k]]
  base[, up_medulla] <- base[, up_medulla] * ifelse(region == "medulla", 2.2, 1)
  base[, up_cortex]  <- base[, up_cortex]  * ifelse(region == "cortex", 2.0, 1)
}
base[region == "VESSEL", ] <- base[region == "VESSEL", ] * 0.2
inten <- round(base, 1)
tic <- round(rowSums(inten) + stats::rgamma(n, shape = 50, rate = 50 / 2000), 1)

utils::write.table(cbind(grid$x, grid$y, tic, inten), file.path(here, "pixels.csv"),
                   sep = ",", row.names = FALSE, col.names = FALSE)
utils::write.table(data.frame(mz = mz), file.path(here, "mz.tsv"), sep = "\t",
                   row.names = FALSE, quote = FALSE)
utils::write.table(data.frame(x = grid$x, y = grid$y, region = region), file.path(here, "labels.tsv"),
                   sep = "\t", row.names = FALSE, quote = FALSE)
utils::write.table(data.frame(column = seq_len(nf), mz = mz,
                              HMDB_ID = c(pick$HMDB.ID, rep(NA, length(noise_mz))),
                              name = c(pick$Compound.Name, rep("noise", length(noise_mz))),
                              super_class = c(pick$super, rep(NA, length(noise_mz)))),
                   file.path(here, "compounds.tsv"), sep = "\t", row.names = FALSE, quote = FALSE)
cat(nf, "features (", nrow(pick), "library compounds +", length(noise_mz), "noise ),", n, "pixels\n")
print(table(region))
