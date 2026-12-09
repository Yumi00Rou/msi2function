# Builds D:/research/msidataset/msi2function/demodata from the simulated tissue tables in
# tools/msidataset (demo_negative, example_full/positive): copies the pixel tables and
# writes each one also as imzML + ibd, so the same data works in Workflow and in Tools.
#
#   Rscript demodata/make_demodata.R          (run from the msi2function folder)
#
# Needs Cardinal 3 (the msidataset analysis environment has it).

suppressPackageStartupMessages(library(Cardinal))
setCardinalVerbose(FALSE)

args <- commandArgs(trailingOnly = FALSE)
self <- normalizePath(sub("^--file=", "", args[grepl("^--file=", args)][1]), winslash = "/")
out_root <- dirname(self)
repo <- dirname(out_root)

sets <- list(
  negative = list(src = file.path(repo, "tools/msidataset/demo_negative"), name = "kidney_negative"),
  positive = list(src = file.path(repo, "tools/msidataset/example_full/positive"), name = "kidney_positive")
)

for (mode in names(sets)) {
  s <- sets[[mode]]
  dst <- file.path(out_root, mode)
  dir.create(dst, recursive = TRUE, showWarnings = FALSE)
  for (f in c("pixels.csv", "mz.tsv", "labels.tsv", "compounds.tsv")) {
    file.copy(file.path(s$src, f), file.path(dst, f), overwrite = TRUE)
  }
  # pixels.csv has no header: x, y, TIC, then one intensity column per m/z in mz.tsv.
  px <- data.table::fread(file.path(dst, "pixels.csv"), header = FALSE, data.table = FALSE)
  mz <- data.table::fread(file.path(dst, "mz.tsv"), data.table = FALSE)$mz
  I <- as.matrix(px[, -(1:3)])
  stopifnot(ncol(I) == length(mz))
  o <- order(mz)
  x <- MSImagingExperiment(
    spectraData = SpectraArrays(list(intensity = t(I[, o, drop = FALSE]))),
    featureData = MassDataFrame(mz = mz[o]),
    pixelData = PositionDataFrame(coord = data.frame(x = px[[1]], y = px[[2]]))
  )
  centroided(x) <- TRUE
  ok <- writeImzML(x, file.path(dst, s$name), bundle = FALSE)
  if (!isTRUE(ok)) stop("writing imzML failed for ", mode)
  # Mark the polarity (MS:1000129 negative scan / MS:1000130 positive scan) in the
  # shared parameter group, so readers can tell the ion mode.
  imz <- file.path(dst, paste0(s$name, ".imzML"))
  xml <- readLines(imz, warn = FALSE)
  term <- if (mode == "negative") '<cvParam cvRef="MS" accession="MS:1000129" name="negative scan" value=""/>' else
    '<cvParam cvRef="MS" accession="MS:1000130" name="positive scan" value=""/>'
  i <- grep('accession="MS:1000579"', xml)[1]  # MS1 spectrum, inside the spectrum param group
  if (!is.na(i)) xml <- append(xml, paste0(sub("<.*$", "", xml[i]), term), after = i)
  writeLines(xml, imz)
  unlink(file.path(dst, paste0(s$name, ".log")))
  cat(sprintf("%s: %d pixels x %d m/z -> %s\n", mode, nrow(I), length(mz), imz))
}
