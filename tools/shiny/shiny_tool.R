# SpatialMetabo Shiny apps: install or start one registered app (tools/shiny/shiny_apps.json).
# Follows tidymass-software backend/shiny-tool.R (2026-12, commit 5ecb8e1):
#   - each app gets a private library; packages come from GitHub via remotes
#     (dependencies first, e.g. jaspershen-lab/mapa before jaspershen-lab/mapashiny),
#     upgrade = "never", dependencies = NA, no vignettes, --no-test-load;
#   - start = the registry's exported function name (never arbitrary R code), called with
#     host/port/launch.browser/options when it accepts them; a returned shiny.appobj is
#     run with shiny::runApp on 127.0.0.1:<port>.
#
#   Rscript shiny_tool.R <request.json>
# request: {action: "install"|"start", package, source, deps: [...], launch, library, port, result}

args <- commandArgs(TRUE)
req <- jsonlite::fromJSON(args[1], simplifyVector = TRUE)
dir.create(req$library, recursive = TRUE, showWarnings = FALSE)
.libPaths(c(req$library, .libPaths()))
Sys.setenv(R_LIBS = paste(.libPaths(), collapse = .Platform$path.sep), R_LIBS_USER = req$library)
options(repos = c(CRAN = "https://cloud.r-project.org"), shiny.launch.browser = FALSE, timeout = 600)

github_repo <- function(src) sub("^github:", "", src)

if (identical(req$action, "install")) {
  if (!requireNamespace("remotes", quietly = TRUE)) install.packages("remotes", lib = req$library)
  if (!requireNamespace("BiocManager", quietly = TRUE)) install.packages("BiocManager", lib = req$library)
  options(repos = BiocManager::repositories())
  for (dep in req$deps) {
    pkg <- basename(github_repo(dep))
    if (!length(find.package(pkg, quiet = TRUE))) {
      cat("Installing dependency", dep, "\n")
      remotes::install_github(github_repo(dep), lib = req$library, upgrade = "never", dependencies = NA,
                              build_vignettes = FALSE, INSTALL_opts = "--no-test-load")
    }
  }
  cat("Installing", req$source, "\n")
  remotes::install_github(github_repo(req$source), lib = req$library, upgrade = "never", dependencies = NA,
                          build_vignettes = FALSE, INSTALL_opts = "--no-test-load")
  if (!dir.exists(file.path(req$library, req$package))) stop("Package was not installed into the app library.")
  if (!req$launch %in% getNamespaceExports(req$package)) stop("Startup function ", req$launch, " is not exported by ", req$package, ".")
  d <- packageDescription(req$package, lib.loc = req$library)
  jsonlite::write_json(list(package = req$package, version = d$Version, sha = d$RemoteSha %||% ""),
                       req$result, auto_unbox = TRUE)
  cat("Installed", req$package, d$Version, "\n")
} else if (identical(req$action, "start")) {
  port <- as.integer(req$port)
  options(shiny.host = "127.0.0.1", shiny.port = port, shiny.launch.browser = FALSE)
  fn <- getExportedValue(req$package, req$launch)
  params <- list()
  f <- names(formals(fn))
  if ("host" %in% f) params$host <- "127.0.0.1"
  if ("port" %in% f) params$port <- port
  if ("launch.browser" %in% f) params$launch.browser <- FALSE
  if ("options" %in% f) params$options <- list(host = "127.0.0.1", port = port, launch.browser = FALSE)
  app <- do.call(fn, params)
  if (inherits(app, "shiny.appobj")) {
    shiny::runApp(app, host = "127.0.0.1", port = port, launch.browser = FALSE)
  } else {
    stop("The startup function returned without running a Shiny application.")
  }
} else {
  stop("unknown action: ", req$action)
}
