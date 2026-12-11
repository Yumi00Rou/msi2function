#!/usr/bin/env Rscript
# MSI2Function entry script: run one UI step through msidataset::run_pipeline().
#
#   Rscript run_stage.R --config <runs/<id>/config.json> --outdir <runs/<id>/outputs>
#
# stdout: one "##PROGRESS <fraction> <cached|start|done> <stage>" line per stage event,
#         plus a few plain log lines.
# exit:   0 done; 3 done with a stopping status (INSUFFICIENT_FEATURES,
#         UNRESOLVED_REGIONS, ...); 1 error (one line "ERROR: ..." on stderr).
# See docs/CONTRACT.md sections 5-7 and docs/R_SIDE.md.

options(warn = 1, stringsAsFactors = FALSE)

STAGES <- c("read_msi_data", "define_roi", "detect_de_features", "generate_pseudo_ms2",
            "match_spectral_library", "calculate_mfc", "embed_features", "select_k",
            "cluster_features", "select_representatives", "retrieve_neighbors",
            "build_llm_evidence")
STEP_TO <- c(s1 = "read_msi_data", s2 = "define_roi", s3 = "detect_de_features",
             s4 = "match_spectral_library", s5 = "calculate_mfc", s6 = "build_llm_evidence")
STEP_FIRST <- c(s1 = "read_msi_data", s2 = "define_roi", s3 = "detect_de_features",
                s4 = "generate_pseudo_ms2", s5 = "calculate_mfc", s6 = "embed_features")

`%||%` <- function(a, b) if (is.null(a)) b else a

CTX <- new.env()  # step / to / outdir, once known, for the error manifest

fail <- function(msg, code = 1L) {
  msg <- gsub("[\r\n]+", " ", msg)
  if (!is.null(CTX$outdir)) try(silent = TRUE, {
    dir.create(CTX$outdir, recursive = TRUE, showWarnings = FALSE)
    jsonlite::write_json(list(step = CTX$step, to = CTX$to, status = "ERROR", error = msg,
                              files = list()),
                         file.path(CTX$outdir, "manifest.json"), auto_unbox = TRUE,
                         null = "null", na = "null", pretty = TRUE)
  })
  cat("ERROR: ", msg, "\n", sep = "", file = stderr())
  flush(stderr())
  quit(save = "no", status = code)
}

log_line <- function(...) { cat(..., "\n", sep = ""); flush(stdout()) }

parse_args <- function(args) {
  out <- list()
  i <- 1L
  while (i <= length(args)) {
    a <- args[[i]]
    if (a %in% c("--config", "--outdir")) {
      if (i == length(args)) fail(paste("missing value for", a))
      out[[sub("^--", "", a)]] <- args[[i + 1L]]
      i <- i + 2L
    } else if (grepl("^--(config|outdir)=", a)) {
      out[[sub("^--([a-z]+)=.*$", "\\1", a)]] <- sub("^--[a-z]+=", "", a)
      i <- i + 1L
    } else fail(paste("unknown argument:", a))
  }
  if (is.null(out$config) || is.null(out$outdir)) fail("usage: run_stage.R --config <config.json> --outdir <dir>")
  out
}

# ---------------------------------------------------------------- config ----

# Turn config.json$pipeline into the list run_pipeline() expects.
# Real keys (patched run_pipeline 0.2.1.9000): input, labels, de, ion_mode,
# spectral, mfc_output_dir, vector_library, evidence, resources, step6.
prepare_pipeline <- function(p, cache_dir) {
  if (!is.list(p) || is.null(names(p))) fail("config.pipeline must be a JSON object")
  # Accept the draft CONTRACT v0 names as aliases.
  if (is.null(p$input) && !is.null(p$data)) { p$input <- p$data; p$data <- NULL }
  if (!is.null(p$pathways)) {
    p$evidence <- utils::modifyList(p$evidence %||% list(), p$pathways)
    p$pathways <- NULL
  }
  if (is.null(p$input$path)) fail("config.pipeline.input.path is required")
  # Check early: run_pipeline() errors obscurely ("invalid 'file' argument")
  # when no configured path exists.
  if (!file.exists(p$input$path)) fail(paste("input data file not found:", p$input$path))
  if (is.character(p$labels) && length(p$labels) == 1L && !file.exists(p$labels))
    fail(paste("labels file not found:", p$labels))
  # CSV m/z may be given as a file (one value per line, or a column named mz).
  if (is.character(p$input$mz) && length(p$input$mz) == 1L) {
    f <- p$input$mz
    if (!file.exists(f)) fail(paste("m/z list file not found:", f))
    tab <- data.table::fread(f, data.table = FALSE, showProgress = FALSE)
    col <- if ("mz" %in% names(tab)) tab$mz else tab[[ncol(tab)]]
    p$input$mz <- as.numeric(col)
  } else if (!is.null(p$input$mz)) {
    p$input$mz <- as.numeric(unlist(p$input$mz))
  }
  if (!is.null(p$de)) {
    if (!is.null(p$de$regions)) p$de$regions <- as.character(unlist(p$de$regions))
    if ("exclude" %in% names(p$de)) p$de$exclude <- as.character(unlist(p$de$exclude))
  }
  # Working directories stay stable across runs. Since msidataset 0.2.1.9002 each
  # stage's cache key covers only what that stage reads (output dirs and workers
  # are not hashed), so a changed step-3 parameter re-runs from step 3 only.
  work <- file.path(cache_dir, "work")
  if (!is.null(p$spectral) || is.null(p$step6)) {
    p$spectral <- p$spectral %||% list()
    p$spectral$output_dir <- p$spectral$output_dir %||% file.path(work, "spectral")
    if (!is.null(p$spectral$workers)) p$spectral$workers <- as.integer(p$spectral$workers)
    dir.create(p$spectral$output_dir, recursive = TRUE, showWarnings = FALSE)
  }
  p$mfc_output_dir <- p$mfc_output_dir %||% file.path(work, "mfc")
  dir.create(p$mfc_output_dir, recursive = TRUE, showWarnings = FALSE)
  if (!is.null(p$evidence)) {
    p$evidence$output_dir <- p$evidence$output_dir %||% file.path(work, "evidence")
    dir.create(p$evidence$output_dir, recursive = TRUE, showWarnings = FALSE)
  }
  p
}

# --------------------------------------------------------------- outputs ----

latest_info <- function(obj, stage) {
  if (is.null(obj)) return(NULL)
  keys <- grep(paste0("^", stage, "(_[0-9]+)?$"), names(obj@process_info), value = TRUE)
  if (!length(keys)) return(NULL)
  obj@process_info[[utils::tail(keys, 1L)]]
}

stage_result_status <- function(obj, stage) {
  r <- latest_info(obj, stage)$result
  s <- if (is.list(r) && !is.data.frame(r)) r$status else NULL
  if (is.null(s) || identical(s, "OK")) NULL else as.character(s)
}

flatten_df <- function(df) {
  df <- as.data.frame(df, check.names = FALSE)
  for (n in names(df)) {
    if (is.list(df[[n]]))
      df[[n]] <- vapply(df[[n]], function(v) paste(as.character(unlist(v)), collapse = "|"), character(1))
    if (is.factor(df[[n]])) df[[n]] <- as.character(df[[n]])
    # Plain TSV without quoting: keep tabs and newlines out of text fields.
    if (is.character(df[[n]])) df[[n]] <- gsub("[\t\r\n]+", " ", df[[n]])
  }
  df
}

new_manifest <- function(step, to) {
  m <- new.env()
  m$step <- step; m$to <- to; m$status <- NULL; m$details <- NULL
  m$files <- list(); m$skipped <- list(); m$counts <- list()
  m
}

add_table <- function(m, outdir, name, df, title) {
  if (is.null(df) || !is.data.frame(df)) {
    m$skipped[[length(m$skipped) + 1L]] <- list(name = name, reason = "not available")
    return(invisible(FALSE))
  }
  df <- flatten_df(df)
  path <- file.path(outdir, name)
  dir.create(dirname(path), recursive = TRUE, showWarnings = FALSE)
  data.table::fwrite(df, path, sep = "\t", na = "NA", quote = FALSE)
  m$files[[length(m$files) + 1L]] <- list(name = name, kind = "table", rows = nrow(df), title = title)
  invisible(TRUE)
}

add_json <- function(m, outdir, name, x, title) {
  path <- file.path(outdir, name)
  dir.create(dirname(path), recursive = TRUE, showWarnings = FALSE)
  jsonlite::write_json(x, path, auto_unbox = TRUE, null = "null", na = "null",
                       digits = NA, pretty = TRUE)
  m$files[[length(m$files) + 1L]] <- list(name = name, kind = "json", title = title)
  invisible(TRUE)
}

skip <- function(m, name, reason) m$skipped[[length(m$skipped) + 1L]] <- list(name = name, reason = reason)

volcano_png <- function(path, de, regions, fc = 0.25) {
  type <- if (isTRUE(capabilities("cairo"))) "cairo" else NULL
  args <- list(filename = path, width = 1400, height = 1200, res = 200)
  if (!is.null(type)) args$type <- type
  do.call(grDevices::png, args)
  on.exit(grDevices::dev.off())
  x <- de$log2FC; y <- -log10(pmax(de$p_value, 1e-300))
  ok <- is.finite(x) & is.finite(y)
  col <- ifelse(de$is_de %in% TRUE, ifelse(x > 0, "#C0392B", "#2471A3"), "#B3B3B3")
  graphics::par(mar = c(4.2, 4.2, 2.5, 1))
  if (!any(ok)) {
    graphics::plot.new(); graphics::title("No finite results"); return(invisible())
  }
  graphics::plot(x[ok], y[ok], pch = 16, cex = 0.6, col = col[ok],
                 xlab = sprintf("log2 FC (%s / %s)", regions[2], regions[1]),
                 ylab = "-log10 p", main = sprintf("%d of %d features differential",
                                                   sum(de$is_de %in% TRUE), nrow(de)))
  graphics::abline(v = c(-fc, fc), lty = 2, col = "grey50")
}

# ------------------------------------------------------------ viz.json ----
# Spatial data the UI draws itself (CONTRACT section 7, "viz"): images are
# row-major uint8, width x height over the pixel grid, base64. 0 = no pixel,
# 1..255 = intensity scaled to the image's 99th percentile. Capped so a real
# dataset stays a few MB.
VIZ_MAX_IMAGES <- 30L

viz_grid <- function(obj) {
  si <- obj@sample_info
  x <- as.integer(si$x); y <- as.integer(si$y)
  list(x0 = min(x), y0 = min(y), width = max(x) - min(x) + 1L, height = max(y) - min(y) + 1L,
       idx = (y - min(y)) * (max(x) - min(x) + 1L) + (x - min(x)) + 1L)
}

viz_encode <- function(g, v) {
  v <- as.numeric(v); v[!is.finite(v) | v < 0] <- 0
  hi <- if (any(v > 0)) stats::quantile(v[v > 0], 0.99, names = FALSE) else 1
  if (!is.finite(hi) || hi <= 0) hi <- max(v, 1)
  q <- 1L + as.integer(round(pmin(v / hi, 1) * 254))
  img <- integer(g$width * g$height)
  img[g$idx] <- q
  jsonlite::base64_enc(as.raw(img))
}

# TIC-normalised intensities of the given features (rows of expression_data).
viz_intensity <- function(obj, ids) {
  ex <- as.matrix(obj@expression_data[ids, , drop = FALSE])
  tic <- suppressWarnings(as.numeric(obj@sample_info$tic))
  if (length(tic) == ncol(ex) && all(is.finite(tic)) && all(tic > 0))
    ex <- sweep(ex, 2L, tic / stats::median(tic), "/")
  ex
}

viz_images <- function(obj, g, ids, labels = NULL) {
  ids <- utils::head(ids[ids %in% rownames(obj@expression_data)], VIZ_MAX_IMAGES)
  if (!length(ids)) return(list())
  ex <- viz_intensity(obj, ids)
  mz <- suppressWarnings(as.numeric(obj@variable_info$mz[match(ids, obj@variable_info$variable_id)]))
  lapply(seq_along(ids), function(i) list(id = ids[[i]], mz = mz[[i]],
    label = if (is.null(labels)) NULL else labels[[i]], data = viz_encode(g, ex[i, ])))
}

write_viz <- function(m, outdir, obj, res, ran, regions, exclude) {
  if (is.null(obj) || !nrow(obj@sample_info)) return(invisible())
  g <- viz_grid(obj)
  out <- list(width = g$width, height = g$height, x0 = g$x0, y0 = g$y0, encoding = "u8-base64")
  vi <- obj@variable_info
  if (ran("read_msi_data")) {
    tic <- suppressWarnings(as.numeric(obj@sample_info$tic))
    if (length(tic) && any(is.finite(tic))) out$tic <- viz_encode(g, tic)
    mean_i <- rowMeans(as.matrix(obj@expression_data), na.rm = TRUE)
    ord <- order(-mean_i)
    keep <- utils::head(ord, 3000L)
    out$spectrum <- list(mz = suppressWarnings(as.numeric(vi$mz[keep])), mean = unname(mean_i[keep]),
                         id = vi$variable_id[keep])
    out$images <- viz_images(obj, g, vi$variable_id[ord])
  }
  if (ran("define_roi") && "region" %in% names(obj@sample_info)) {
    r <- as.character(obj@sample_info$region)
    lev <- sort(unique(r[!is.na(r) & nzchar(r)]))
    codes <- integer(g$width * g$height)
    codes[g$idx] <- match(r, lev, nomatch = 255L)
    out$regions <- list(data = jsonlite::base64_enc(as.raw(codes)),
      legend = lapply(lev, function(l) list(name = l, pixels = sum(r == l, na.rm = TRUE),
        role = if (identical(l, regions[1])) "reference" else if (identical(l, regions[2])) "comparison"
               else if (l %in% exclude) "excluded" else "unused")))
  }
  if (ran("detect_de_features")) {
    de <- latest_info(obj, "detect_de_features")$result
    if (is.data.frame(de) && nrow(de)) {
      de <- de[de$is_de %in% TRUE, , drop = FALSE]
      de <- de[order(de$fdr, -abs(de$log2FC)), , drop = FALSE]
      pick <- unlist(lapply(split(de$feature_id, de$direction), function(v) utils::head(v, 8L)), use.names = FALSE)
      pick <- de$feature_id[de$feature_id %in% pick]
      out$images <- viz_images(obj, g, pick, labels = de$direction[match(pick, de$feature_id)])
    }
  }
  mem <- res$clusters$members
  if (ran("cluster_features") && is.data.frame(mem) && nrow(mem)) {
    ids <- intersect(unique(mem$feature_id), rownames(obj@expression_data))
    ex <- viz_intensity(obj, ids)
    # Scale each feature to its 99th percentile so no single ion dominates the module mean.
    s <- apply(ex, 1L, function(v) { h <- stats::quantile(v[v > 0], 0.99, names = FALSE); if (is.finite(h) && h > 0) h else 1 })
    ex <- pmin(ex / s, 1)
    out$modules <- lapply(split(mem$feature_id, mem$cluster_id), function(f) {
      f <- intersect(f, rownames(ex))
      list(n = length(f), data = viz_encode(g, colMeans(ex[f, , drop = FALSE])))
    })
  }
  if (length(setdiff(names(out), c("width", "height", "x0", "y0", "encoding")))) {
    add_json(m, outdir, "viz.json", out, "Spatial data for charts")
    m$files[[length(m$files)]]$kind <- "viz"
  }
  invisible()
}

write_outputs <- function(res, step, to, outdir, pipeline) {
  dir.create(outdir, recursive = TRUE, showWarnings = FALSE)
  m <- new_manifest(step, to)
  obj <- res$object
  last <- match(to, STAGES)
  # Write only the files of this step's own stages (CONTRACT section 7);
  # an unknown step id writes everything up to `to`.
  first <- if (!is.na(step) && step %in% names(STEP_FIRST)) match(STEP_FIRST[[step]], STAGES) else 1L
  ran <- function(stage) { i <- match(stage, STAGES); i >= min(first, last) && i <= last }
  guard <- function(name, expr) tryCatch(expr, error = function(e)
    skip(m, name, paste("write failed:", conditionMessage(e))))

  # s1: data summary
  if (ran("read_msi_data") && !is.null(obj)) guard("summary.json", {
    v <- obj@variable_info
    mz <- suppressWarnings(as.numeric(v$mz))
    info <- latest_info(obj, "read_msi_data")
    fin <- mz[is.finite(mz)]
    axis <- info$axis %||% info$requested_axis %||%
      (if (identical(info$format, "csv")) (if (length(fin)) "csv_supplied" else "none") else NA)
    add_json(m, outdir, "summary.json", list(
      pixels = nrow(obj@sample_info), features = nrow(v),
      mz_min = if (length(fin)) min(fin) else NULL, mz_max = if (length(fin)) max(fin) else NULL,
      mz_axis = axis, format = info$format,
      x_range = range(obj@sample_info$x), y_range = range(obj@sample_info$y)), "Data summary")
  })

  de_cfg <- pipeline$de %||% list()
  regions <- de_cfg$regions %||% c("periportal", "pericentral")
  exclude <- if ("exclude" %in% names(de_cfg)) de_cfg$exclude else "VESSEL"

  # s2: region table
  if (ran("define_roi") && !is.null(obj) && "region" %in% names(obj@sample_info)) guard("regions.tsv", {
    tab <- as.data.frame(table(region = obj@sample_info$region), stringsAsFactors = FALSE)
    names(tab) <- c("region", "pixels")
    tab$role <- ifelse(tab$region == regions[1], "reference",
                ifelse(tab$region == regions[2], "comparison",
                ifelse(tab$region %in% exclude, "excluded", "unused")))
    add_table(m, outdir, "regions.tsv", tab, "Regions")
    m$counts$regions <- nrow(tab)
  })

  # s3: differential features
  if (ran("detect_de_features")) {
    de <- latest_info(obj, "detect_de_features")$result
    if (is.data.frame(de)) guard("de_features.tsv", {
      mz <- obj@variable_info$mz[match(de$feature_id, obj@variable_info$variable_id)]
      out <- data.frame(feature = de$feature_id, mz = mz, log2fc = de$log2FC, p = de$p_value,
                        fdr = de$fdr, direction = de$direction, is_de = de$is_de,
                        n_tiles = de$n_tiles)
      add_table(m, outdir, "de_features.tsv", out, "Differential features")
      m$counts$de_features <- sum(de$is_de %in% TRUE)
      m$counts$n_tiles <- if (nrow(de)) de$n_tiles[1] else 0L
      guard("volcano.png", {
        volcano_png(file.path(outdir, "volcano.png"), de, regions, pipeline$params$de$log2fc %||% 0.25)
        m$files[[length(m$files) + 1L]] <- list(name = "volcano.png", kind = "plot", title = "Volcano plot")
      })
    }) else {
      skip(m, "de_features.tsv", "no differential result")
      if (is.list(de)) m$details <- de[setdiff(names(de), "status")]
    }
  }

  # s4: pseudo-MS2 pairs and spectral hits
  if (ran("generate_pseudo_ms2")) {
    pairs <- latest_info(obj, "generate_pseudo_ms2")$result
    if (is.data.frame(pairs)) guard("pseudo_ms2_pairs.tsv", {
      add_table(m, outdir, "pseudo_ms2_pairs.tsv", pairs, "Pseudo-MS2 precursor-fragment pairs")
      m$counts$pseudo_ms2_pairs <- nrow(pairs)
    }) else skip(m, "pseudo_ms2_pairs.tsv", "no pseudo-MS2 result")
  }
  if (ran("match_spectral_library")) {
    mr <- latest_info(obj, "match_spectral_library")$result
    ar <- tryCatch(mr$step6@annotation_results, error = function(e) NULL)
    hits <- ar$merged_candidates %||% ar$entropy_candidates
    if (is.data.frame(hits)) guard("spectral_hits.tsv", {
      add_table(m, outdir, "spectral_hits.tsv", hits, "Spectral library hits")
      m$counts$spectral_hits <- nrow(hits)
    }) else skip(m, "spectral_hits.tsv", if (!is.null(pipeline$step6)) "step6 supplied in config" else "no spectral match result")
  }

  # s5: MFC candidates, kept and excluded
  if (ran("calculate_mfc")) {
    mfc <- latest_info(obj, "calculate_mfc")$result
    if (is.list(mfc) && (is.data.frame(mfc$candidates) || is.data.frame(mfc$removed))) guard("mfc_candidates.tsv", {
      kept <- mfc$candidates; removed <- mfc$removed
      if (is.data.frame(kept)) { kept <- flatten_df(kept); kept$kept <- TRUE }
      if (is.data.frame(removed)) { removed <- flatten_df(removed); removed$kept <- FALSE }
      all <- data.table::rbindlist(list(kept, removed), fill = TRUE, use.names = TRUE)
      if (!"filter_reason" %in% names(all)) all$filter_reason <- NA_character_
      add_table(m, outdir, "mfc_candidates.tsv", all, "MFC candidates")
      m$counts$mfc_kept <- if (is.data.frame(kept)) nrow(kept) else 0L
      m$counts$mfc_excluded <- if (is.data.frame(removed)) nrow(removed) else 0L
    }) else skip(m, "mfc_candidates.tsv", "no MFC result")
  }

  # s6: k selection, modules, neighbors, evidence
  if (ran("select_k")) {
    tab <- res$selection$table
    if (is.data.frame(tab) && nrow(tab)) guard("k_selection.tsv",
      add_table(m, outdir, "k_selection.tsv", tab, "k selection")) else skip(m, "k_selection.tsv", "no k selection table")
    m$counts$selected_k <- res$selection$selected_k
  }
  if (ran("cluster_features")) {
    mem <- res$clusters$members
    if (is.data.frame(mem) && nrow(mem)) guard("modules.tsv", {
      st <- res$clusters$stability
      out <- data.frame(module = mem$cluster_id, feature = mem$feature_id,
                        stability = if (is.data.frame(st)) st$median_jaccard[match(mem$cluster_id, st$cluster_id)] else NA_real_,
                        stability_status = if (is.data.frame(st)) st$status[match(mem$cluster_id, st$cluster_id)] else NA_character_,
                        silhouette = mem$silhouette_sample, PC1 = mem$PC1, PC2 = mem$PC2)
      add_table(m, outdir, "modules.tsv", out, "Modules")
      m$counts$modules <- length(unique(mem$cluster_id))
    }) else skip(m, "modules.tsv", "no module membership")
  }
  if (ran("select_representatives") && is.data.frame(res$representatives) && nrow(res$representatives))
    guard("representatives.tsv", add_table(m, outdir, "representatives.tsv", res$representatives, "Module representatives"))
  if (ran("retrieve_neighbors")) {
    nb <- res$neighbors$neighbors
    if (is.data.frame(nb) && nrow(nb)) guard("neighbors.tsv",
      add_table(m, outdir, "neighbors.tsv", nb, "Library neighbors")) else skip(m, "neighbors.tsv", "no neighbors")
  }
  if (ran("build_llm_evidence")) {
    views <- res$evidence$views
    if (length(views)) for (cid in names(views)) guard(paste0("evidence/", cid, ".json"),
      add_json(m, outdir, paste0("evidence/", cid, ".json"), views[[cid]], paste("Evidence, module", cid)))
    else skip(m, "evidence/", "no evidence views")
  }
  guard("viz.json", write_viz(m, outdir, obj, res, ran, regions, exclude))
  m
}

# Status that turns into exit code 3: run_pipeline's res$status, else a
# non-OK result status recorded by the last stages that ran (for example
# detect_de_features returns UNRESOLVED_REGIONS without setting res$status).
final_status <- function(res, to) {
  if (!is.null(res$status)) return(as.character(res$status))
  last <- match(to, STAGES)
  for (stage in STAGES[seq_len(min(last, 6L))]) {
    s <- stage_result_status(res$object, stage)
    if (!is.null(s)) return(s)
  }
  NULL
}

write_manifest <- function(m, outdir, extra = list()) {
  obj <- function(x) if (length(x)) x else structure(list(), names = character())
  x <- c(list(step = m$step, to = m$to, status = m$status, files = m$files,
              skipped = m$skipped, counts = obj(m$counts), details = m$details), extra)
  jsonlite::write_json(x, file.path(outdir, "manifest.json"), auto_unbox = TRUE,
                       null = "null", na = "null", digits = NA, pretty = TRUE)
}

# ------------------------------------------------------------------ main ----

main <- function() {
  a <- parse_args(commandArgs(trailingOnly = TRUE))
  CTX$outdir <- a$outdir
  if (!file.exists(a$config)) fail(paste("config file not found:", a$config))
  suppressPackageStartupMessages({
    for (p in c("jsonlite", "data.table")) if (!requireNamespace(p, quietly = TRUE)) fail(paste("R package missing:", p))
    if (!requireNamespace("msidataset", quietly = TRUE)) fail("R package missing: msidataset")
    library(msidataset)
  })
  cfg <- tryCatch(jsonlite::fromJSON(a$config, simplifyVector = TRUE, simplifyDataFrame = FALSE,
                                     simplifyMatrix = FALSE),
                  error = function(e) fail(paste("cannot parse config:", conditionMessage(e))))
  step <- cfg$step %||% NA_character_
  to <- cfg$to %||% (if (!is.na(step) && step %in% names(STEP_TO)) STEP_TO[[step]] else NULL)
  CTX$step <- step; CTX$to <- to
  if (is.null(to) || !to %in% STAGES) fail(paste("invalid 'to' stage:", format(to)))
  if (is.null(cfg$cache_dir) || !nzchar(cfg$cache_dir)) fail("config.cache_dir is required")
  pipeline <- prepare_pipeline(cfg$pipeline, cfg$cache_dir)
  outdir <- a$outdir
  dir.create(outdir, recursive = TRUE, showWarnings = FALSE)

  log_line("msidataset ", as.character(utils::packageVersion("msidataset")),
           " | step ", step, " | to ", to, " | cache ", cfg$cache_dir)
  report <- function(info) {
    cat(sprintf("##PROGRESS %.3f %s %s\n", info$fraction, info$event, info$stage))
    flush(stdout())
  }
  res <- msidataset::run_pipeline(pipeline, to = to, cache_dir = cfg$cache_dir, progress = report)

  m <- write_outputs(res, step, to, outdir, pipeline)
  m$status <- final_status(res, to)
  write_manifest(m, outdir, list(versions = cfg$versions,
    msidataset = as.character(utils::packageVersion("msidataset"))))
  if (!is.null(m$status)) {
    log_line("finished with status ", m$status)
    return(3L)
  }
  log_line("finished")
  0L
}

code <- tryCatch(main(), error = function(e) {
  msg <- conditionMessage(e)
  fail(if (nzchar(msg)) msg else "unknown error")
})
quit(save = "no", status = code)
