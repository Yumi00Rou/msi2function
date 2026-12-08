# Install Cardinal (and CardinalIO, matter, ...) from Bioconductor into the
# current R library when conda could not provide it (osx-arm64, 2026-12-08).
# Run inside the msidataset env: micromamba run -p <env> Rscript install_cardinal.R
# Prints "CARDINAL_VERSION <v>" on success; exits 1 on failure.
options(repos = c(CRAN = "https://cloud.r-project.org"), Ncpus = max(1L, parallel::detectCores() - 1L))
# conda's R Makeconf has no CC17/CC23 entries, so packages that request
# C17 (locfit, EBImage, ...) stop with "C17 standard requested but CC17 is
# not defined" (CI 2026-12-08). Supply them for this install only.
mk <- tempfile("Makevars")
writeLines(c("CC17 = $(CC) -std=gnu17", "C17FLAGS = $(CFLAGS)",
             "CC23 = $(CC) -std=gnu2x", "C23FLAGS = $(CFLAGS)"), mk)
Sys.setenv(R_MAKEVARS_USER = mk)
if (!requireNamespace("Cardinal", quietly = TRUE)) {
  if (!requireNamespace("BiocManager", quietly = TRUE)) install.packages("BiocManager")
  BiocManager::install("Cardinal", update = FALSE, ask = FALSE, type = "source")
}
if (!requireNamespace("Cardinal", quietly = TRUE)) {
  cat("ERROR: Cardinal could not be installed\n", file = stderr())
  quit(status = 1L)
}
cat("CARDINAL_VERSION", as.character(utils::packageVersion("Cardinal")), "\n")
