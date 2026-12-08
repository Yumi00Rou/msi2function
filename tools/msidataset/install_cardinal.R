# Install Cardinal (and CardinalIO, matter, ...) from Bioconductor into the
# current R library when conda could not provide it (osx-arm64, 2026-12-08).
# Run inside the msidataset env: micromamba run -p <env> Rscript install_cardinal.R
# Prints "CARDINAL_VERSION <v>" on success; exits 1 on failure.
options(repos = c(CRAN = "https://cloud.r-project.org"), Ncpus = max(1L, parallel::detectCores() - 1L))
if (!requireNamespace("Cardinal", quietly = TRUE)) {
  if (!requireNamespace("BiocManager", quietly = TRUE)) install.packages("BiocManager")
  BiocManager::install("Cardinal", update = FALSE, ask = FALSE, type = "source")
}
if (!requireNamespace("Cardinal", quietly = TRUE)) {
  cat("ERROR: Cardinal could not be installed\n", file = stderr())
  quit(status = 1L)
}
cat("CARDINAL_VERSION", as.character(utils::packageVersion("Cardinal")), "\n")
