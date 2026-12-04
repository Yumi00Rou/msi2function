#!/usr/bin/env python3
"""Find the msidataset reference resources on a server and pack them for MSI2Function.

The negative-mode files are located by name and confirmed by the SHA-256 recorded in
msidataset's inst/config/reference_lock.yaml, so a file is only packed if it is the
exact one the package was validated with. Pathway tables and optional positive-mode
libraries are added from paths you give.

Example
  python3 pack_msidataset_reference.py \
      --lock msidataset/inst/config/reference_lock.yaml \
      --search /data/shared /home/xiaoyu \
      --extra pathways/hmdb_pathways.tsv=/data/shared/pathways.tsv \
      --extra pathways/hmdb_reactome.tsv=/data/shared/hmdb_reactome.tsv \
      --positive ms2_library=/data/pos/lipidblast_hmdb_positive.rds \
      --positive matching_config=/data/pos/matching_config.yaml \
      --positive ms1_library=/data/pos/msi_database_ms1_flat_v2.rds \
      --positive vector_ids=/data/shared/vector_library/ids.tsv \
      --version 2026.12 --out ./reference-build

Exit status: 0 packed, 2 some locked files were not found or did not match, 1 other error.
Uses only the Python 3.8+ standard library.
"""

import argparse
import hashlib
import json
import os
import shutil
import sys
import tarfile
from datetime import datetime, timezone

CHUNK = 8 * 1024 * 1024


def sha256_of(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        while True:
            block = handle.read(CHUNK)
            if not block:
                break
            digest.update(block)
    return digest.hexdigest()


def read_lock(path):
    """reference_lock.yaml is written in JSON syntax; fall back to PyYAML if it is not."""
    with open(path, encoding="utf-8") as handle:
        text = handle.read()
    try:
        data = json.loads(text)
    except ValueError:
        try:
            import yaml  # type: ignore
        except ImportError:
            sys.exit("The lock file is not JSON and PyYAML is not installed (pip install pyyaml).")
        data = yaml.safe_load(text)
    resources = data.get("resources")
    if not isinstance(resources, dict) or not resources:
        sys.exit("No resources found in " + path)
    return resources


def index_files(roots, wanted_names, max_depth):
    """Map each wanted basename to every readable regular file with that name under roots."""
    found = {name: [] for name in wanted_names}
    for root in roots:
        root = os.path.abspath(os.path.expanduser(root))
        base_depth = root.rstrip(os.sep).count(os.sep)
        for current, dirs, files in os.walk(root, onerror=lambda e: None, followlinks=False):
            if max_depth is not None and current.count(os.sep) - base_depth >= max_depth:
                dirs[:] = []
            dirs[:] = [d for d in dirs if not d.startswith(".")]
            for name in files:
                if name in found:
                    path = os.path.join(current, name)
                    if os.path.isfile(path) and os.access(path, os.R_OK):
                        found[name].append(path)
    return found


def place(src, dest, link):
    # Resolve symlinks first: os.link() on Linux links the symlink itself, and a
    # symlink in the staged tree would be archived as a 0-byte link (fixed 2026-12-03).
    src = os.path.realpath(src)
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    if os.path.exists(dest):
        os.remove(dest)
    if link:
        try:
            os.link(src, dest)
            return
        except OSError:
            pass  # different file system: copy instead
    shutil.copy2(src, dest)


def safe_relative(path):
    norm = os.path.normpath(path)
    if os.path.isabs(norm) or norm.startswith(".."):
        sys.exit("Refusing a destination outside the archive: " + path)
    return norm


def parse_pairs(values, option):
    pairs = []
    for value in values or []:
        if "=" not in value:
            sys.exit(f"{option} expects NAME=PATH, got: {value}")
        name, path = value.split("=", 1)
        if path.startswith("@"):
            # KEY=@rel: a file or folder already in the archive (shared, not copied twice).
            pairs.append((name.strip(), "@" + safe_relative(path[1:])))
            continue
        path = os.path.abspath(os.path.expanduser(path))
        if not os.path.isfile(path):
            sys.exit(f"{option} file not found: {path}")
        pairs.append((name.strip(), path))
    return pairs


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--lock", required=True, help="msidataset inst/config/reference_lock.yaml")
    parser.add_argument("--search", nargs="+", required=True, help="directories to search")
    parser.add_argument("--out", required=True, help="working directory for the staged tree and archive")
    parser.add_argument("--version", default=datetime.now(timezone.utc).strftime("%Y.%m.%d"),
                        help="reference package version (default: today)")
    parser.add_argument("--extra", action="append", metavar="DEST=PATH",
                        help="extra file to pack at DEST inside the archive, e.g. pathway tables")
    parser.add_argument("--positive", action="append", metavar="KEY=PATH",
                        help="positive-mode resource (ms2_library, matching_config, ms1_library, ms1_project_root, "
                             "vector_ids); KEY=@path references a file or folder already in the archive")
    parser.add_argument("--max-depth", type=int, default=None, help="limit directory depth while searching")
    parser.add_argument("--link", action="store_true", help="hard-link instead of copying where possible")
    parser.add_argument("--no-archive", action="store_true", help="stage and verify only, do not write .tar.gz")
    args = parser.parse_args()

    resources = read_lock(args.lock)
    extras = parse_pairs(args.extra, "--extra")
    positives = parse_pairs(args.positive, "--positive")

    name = f"msidataset-reference-{args.version}"
    stage = os.path.join(os.path.abspath(args.out), name)
    os.makedirs(stage, exist_ok=True)

    files = {k: v for k, v in resources.items() if v.get("sha256")}
    directories = {k: v for k, v in resources.items() if not v.get("sha256")}
    wanted = {os.path.basename(v["path"]) for v in files.values()}
    print(f"Searching {len(args.search)} location(s) for {len(files)} locked file(s)...", flush=True)
    candidates = index_files(args.search, wanted, args.max_depth)

    manifest, missing = [], []
    hash_cache = {}
    for key, entry in sorted(files.items()):
        rel = safe_relative(entry["path"])
        expected = entry["sha256"].lower()
        match = None
        tried = candidates.get(os.path.basename(rel), [])
        for path in tried:
            real = os.path.realpath(path)
            if real not in hash_cache:
                print(f"  hashing {path}", flush=True)
                hash_cache[real] = sha256_of(path)
            if hash_cache[real] == expected:
                match = path
                break
        if match is None:
            missing.append((key, rel, len(tried)))
            print(f"  MISSING {key}: {rel} ({len(tried)} file(s) with that name, none with the locked SHA-256)")
            continue
        place(match, os.path.join(stage, rel), args.link)
        manifest.append((rel, expected, os.path.getsize(match), key, match))
        print(f"  ok      {key}: {rel}")

    for key, entry in directories.items():
        os.makedirs(os.path.join(stage, safe_relative(entry["path"])), exist_ok=True)

    for dest, src in extras:
        rel = safe_relative(dest)
        place(src, os.path.join(stage, rel), args.link)
        manifest.append((rel, sha256_of(src), os.path.getsize(src), "extra", src))
        print(f"  extra   {rel}")

    if positives:
        entries = {}
        names = [os.path.basename(src) for _, src in positives if not src.startswith("@")]
        if len(set(names)) != len(names):
            sys.exit("Two --positive files share a file name; rename one before packing.")
        packed = {row[0]: row[1] for row in manifest}
        for key, src in positives:
            if src.startswith("@"):
                target = src[1:]
                if target in packed:
                    digest = packed[target]
                elif os.path.isdir(os.path.join(stage, target)):
                    digest = None
                else:
                    sys.exit(f"--positive {key}={src}: {target} is not in the archive")
                # Relative to positive/resources.yaml, which sits one level below the root.
                entry = {"path": "../" + target.replace(os.sep, "/")}
                if digest:
                    entry["sha256"] = digest
                entries[key] = entry
                print(f"  positive {key}: -> {target} (shared)")
                continue
            rel = safe_relative(os.path.join("positive", os.path.basename(src)))
            place(src, os.path.join(stage, rel), args.link)
            digest = sha256_of(src)
            manifest.append((rel, digest, os.path.getsize(src), "positive:" + key, src))
            entries[key] = {"path": os.path.basename(src), "sha256": digest}
            print(f"  positive {key}: {rel}")
        # Relative paths in a resources YAML resolve against the YAML's own directory.
        # JSON is valid YAML, so msidataset reads this with yaml::read_yaml().
        with open(os.path.join(stage, "positive", "resources.yaml"), "w", encoding="utf-8") as handle:
            json.dump({"ion_mode": "positive", "resources": entries}, handle, indent=2)
            handle.write("\n")

    shutil.copy2(args.lock, os.path.join(stage, "reference_lock.yaml"))
    with open(os.path.join(stage, "MANIFEST.tsv"), "w", encoding="utf-8") as handle:
        handle.write("path\tsha256\tbytes\trole\tsource\n")
        for row in sorted(manifest):
            handle.write("\t".join(str(x) for x in row) + "\n")
    with open(os.path.join(stage, "PACKAGE.json"), "w", encoding="utf-8") as handle:
        json.dump({"name": name, "version": args.version,
                   "created": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                   "negative_complete": not missing,
                   "positive_included": bool(positives),
                   "missing": [{"key": k, "path": p} for k, p, _ in missing]}, handle, indent=2)

    if missing:
        print(f"\n{len(missing)} locked file(s) not found. Nothing archived; staged tree kept at {stage}.")
        print("Add more --search locations, or ask the package authors for these files:")
        for key, rel, _ in missing:
            print(f"  {key}: {rel}")
        return 2

    if not args.no_archive:
        archive = os.path.join(os.path.abspath(args.out), name + ".tar.gz")
        print(f"\nWriting {archive} ...", flush=True)
        with tarfile.open(archive, "w:gz", dereference=True) as tar:
            tar.add(stage, arcname=name)
        digest = sha256_of(archive)
        with open(archive + ".sha256", "w", encoding="utf-8") as handle:
            handle.write(f"{digest}  {os.path.basename(archive)}\n")
        print(f"Done: {archive}\nSHA-256 {digest}")
    total = sum(row[2] for row in manifest)
    print(f"{len(manifest)} file(s), {total / 1e9:.2f} GB before compression.")
    print(f"Set MSIDATASET_REFERENCE_ROOT to the unpacked '{name}' directory.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
