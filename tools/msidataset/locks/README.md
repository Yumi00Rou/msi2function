# Lock files

Installs use only a per-platform lock file, never `environment.yml` directly
(guide section 7.2). No lock is committed yet: it has to be solved for
osx-arm64 on a Mac or in CI (GitHub Actions `macos-14`), not on Windows.

Generate (conda-lock, explicit format, one file per platform):

```sh
conda-lock lock -f tools/msidataset/environment.yml -p osx-arm64 \
  --kind explicit --filename-template 'tools/msidataset/locks/conda-{platform}.lock'
```

This writes `locks/conda-osx-arm64.lock`. Before committing it, run the M0
dry-run (guide 7.4): every package must resolve from conda-forge/bioconda for
osx-arm64 (watch `bioconductor-cardinal`); pin the solved versions back into
`environment.yml`.

Install with the bundled micromamba:

```sh
MAMBA_ROOT_PREFIX=<root>/mamba micromamba create -p <root>/envs/msidataset \
  -f tools/msidataset/locks/conda-osx-arm64.lock --yes
micromamba run -p <root>/envs/msidataset R CMD INSTALL \
  tools/msidataset/vendor/massdataset_0.99.3.tar.gz \
  tools/msidataset/vendor/msidataset_0.2.1.9000.tar.gz
```

Record the lock file's SHA-256 in `tool.yaml` (`lock_sha256`).
