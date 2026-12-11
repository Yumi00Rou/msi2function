#!/usr/bin/env Rscript
# SpatialMetabo Tools worker: one long-lived R process holding the loaded dataset.
#
#   Rscript tools_worker.R --cache <dir>
#
# stdin : one JSON request per line  {"id": 1, "cmd": "ion_image", "params": {...}}
# stdout: "##PROGRESS <id> <fraction> <stage>" while working, then exactly one of
#         "##RESULT <id> <json>"  or  "##ERROR <id> <message>"
# Other lines (package messages, warnings) are log output.

options(warn = 1, stringsAsFactors = FALSE)
args <- commandArgs(trailingOnly = FALSE)
self <- sub("^--file=", "", args[grepl("^--file=", args)][1])
here <- dirname(normalizePath(self, winslash = "/"))
targs <- commandArgs(trailingOnly = TRUE)
cache_dir <- if (length(i <- which(targs == "--cache")) && length(targs) > i) targs[[i + 1L]] else NULL

suppressPackageStartupMessages({
  library(jsonlite)
  library(Cardinal)
})
source(file.path(here, "msi_tools.R"), local = FALSE)

DS <- NULL
out <- function(...) { cat(..., "\n", sep = ""); flush(stdout()) }
one_line <- function(s) gsub("[\r\n]+", " ", s)
cells_of <- function(x) as.integer(unlist(x))

handle <- function(id, cmd, p) {
  progress <- function(f, stage) out("##PROGRESS ", id, " ", sprintf("%.3f", f), " ", stage)
  need <- function() if (is.null(DS)) stop("No dataset is loaded.")
  switch(cmd,
    ping = list(ok = TRUE, uwot = requireNamespace("uwot", quietly = TRUE),
                cardinal = as.character(utils::packageVersion("Cardinal"))),
    load = {
      DS <<- NULL; gc()
      DS <<- mt_load(p$path, cache_dir = cache_dir, progress = progress, workers = as.integer(p$workers %||% 4L),
                     mz = if (is.null(p$mz)) NULL else if (is.list(p$mz)) as.numeric(unlist(p$mz)) else p$mz)
      list(path = DS$path, width = DS$width, height = DS$height, pixels = length(DS$cell),
           mz_min = DS$mz_range[1], mz_max = DS$mz_range[2], peaks = length(DS$peaks$mz),
           ion_mode = DS$ion_mode, pixel_size = DS$pixel_size, centroided = DS$centroided)
    },
    ion_image = { need(); mt_ion_image(DS, as.numeric(unlist(p$mz)), p$tol, p$unit, p$normalize, p$upper) },
    tic_image = { need(); mt_tic_image(DS, p$upper %||% 0.99) },
    mean_spectrum = { need(); mt_mean_spectrum(DS, if (length(p$cells)) cells_of(p$cells) else NULL, p$n_peaks %||% 200) },
    segment = { need(); mt_segment(DS, p$method, as.integer(p$k), as.integer(p$seed), r = p$r %||% 1, s = p$s %||% 3) },
    roi_stats = {
      need()
      rois <- lapply(p$rois, function(r) list(name = r$name, cells = cells_of(r$cells)))
      mt_roi_stats(DS, rois, if (is.null(p$mz)) NULL else as.numeric(p$mz), p$tol %||% 10, p$unit %||% "ppm", p$normalize %||% "none")
    },
    diff = { need(); mt_diff(DS, cells_of(p$cells_a), cells_of(p$cells_b), p$method, p$fc, p$padj, p$top_n %||% 30) },
    group_values = {
      need()
      groups <- lapply(p$groups, function(g) list(name = g$name, cells = cells_of(g$cells)))
      mt_group_values(DS, as.numeric(p$mz), groups, p$tol %||% 10, p$unit %||% "ppm", p$normalize %||% "none")
    },
    stop(paste("unknown command:", cmd))
  )
}
`%||%` <- function(a, b) if (is.null(a)) b else a

con <- file("stdin", open = "r")
out("##READY")
repeat {
  line <- readLines(con, n = 1L, warn = FALSE)
  if (!length(line)) break
  if (!nzchar(trimws(line))) next
  req <- tryCatch(fromJSON(line, simplifyVector = FALSE), error = function(e) NULL)
  if (is.null(req)) { out("##ERROR 0 bad request"); next }
  id <- req$id %||% 0
  res <- tryCatch(handle(id, req$cmd, req$params %||% list()),
                  error = function(e) structure(conditionMessage(e), class = "tool_error"))
  if (inherits(res, "tool_error")) out("##ERROR ", id, " ", one_line(unclass(res)))
  else out("##RESULT ", id, " ", toJSON(res, auto_unbox = TRUE, digits = 6, na = "null", null = "null", dataframe = "rows"))
}
