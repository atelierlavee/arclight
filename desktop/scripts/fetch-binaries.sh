#!/usr/bin/env bash
# Downloads the programs the Mac app carries: Postgres 17 (with pg_dump and
# psql, which backups need, and pgvector, which the AI features need) and
# ffmpeg/ffprobe. Cached in resources/; run again after changing a version
# below. Runs on the Mac (uses lipo, xcrun; pgvector needs Xcode Command Line
# Tools: xcode-select --install).
set -euo pipefail

PG_VERSION="17.12-1"
# EnterpriseDB's macOS binaries: relocatable (libraries load from
# @loader_path/../lib), and unlike the embedded-postgres packages they
# include pg_dump and psql.
PG_URL="https://get.enterprisedb.com/postgresql/postgresql-${PG_VERSION}-osx-binaries.zip"
# EDB's build has no pgvector, so it is compiled here against that same
# Postgres. Without it the app still runs, with the vector AI features off
# (apps/server/src/ai/vectorStore.ts).
PGVECTOR_VERSION="0.8.1"
PGVECTOR_URL="https://github.com/pgvector/pgvector/archive/refs/tags/v${PGVECTOR_VERSION}.tar.gz"
# Static arm64 builds, pinned so a rebuild gets the same ffmpeg.
FFMPEG_BUILD="1795207104_9.1"
FFMPEG_BASE="https://ffmpeg.martin-riedl.de/download/macos/arm64/${FFMPEG_BUILD}"

cd "$(dirname "$0")/.."
mkdir -p resources/bin resources/.downloads
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Kept (outside what the app packages) so building pgvector again later
# doesn't mean downloading Postgres again.
PG_ZIP="resources/.downloads/postgresql-${PG_VERSION}.zip"
pg_zip() {
  if [[ ! -f "$PG_ZIP" ]]; then
    echo "Downloading Postgres ${PG_VERSION}…"
    curl -fL --progress-bar -o "$PG_ZIP.part" "$PG_URL" && mv "$PG_ZIP.part" "$PG_ZIP"
  fi
}

if [[ "$(cat resources/pgsql/VERSION 2>/dev/null)" != "$PG_VERSION" ]]; then
  pg_zip
  rm -rf resources/pgsql
  # Only the server and its tools: the zip also carries pgAdmin and
  # StackBuilder, several hundred MB the app has no use for.
  unzip -q "$PG_ZIP" 'pgsql/bin/*' 'pgsql/lib/*' 'pgsql/share/*' -d resources
  rm -rf resources/pgsql/lib/*.a resources/pgsql/lib/postgresql/pgxs resources/pgsql/share/doc
  # Universal binaries; keep only Apple Silicon to halve their size.
  if command -v lipo >/dev/null; then
    while IFS= read -r -d '' f; do
      if lipo -info "$f" 2>/dev/null | grep -q "Architectures in the fat file"; then
        lipo -thin arm64 "$f" -output "$f.thin" && mv "$f.thin" "$f"
      fi
    done < <(find resources/pgsql -type f \( -perm -u+x -o -name '*.dylib' -o -name '*.so' \) -print0)
  fi
  echo "$PG_VERSION" > resources/pgsql/VERSION
fi

build_pgvector() {
  if ! xcrun -f clang >/dev/null 2>&1 || ! command -v make >/dev/null; then
    echo "Building pgvector needs Xcode Command Line Tools: run xcode-select --install" >&2
    return 1
  fi
  # Called from an if, where set -e is off: each step checks itself.
  pg_zip || return 1
  echo "Building pgvector ${PGVECTOR_VERSION}…"
  # The full Postgres this time: building needs its headers (include/) and
  # build files (lib/pgxs), which the app itself doesn't ship.
  unzip -q "$PG_ZIP" 'pgsql/bin/*' 'pgsql/lib/*' 'pgsql/include/*' 'pgsql/share/*' -d "$tmp/pgfull" || return 1
  local root pgc src pkglib sharedir libdest extdest lib
  root="$(cd "$tmp/pgfull/pgsql" && pwd -P)"
  pgc="$root/bin/pg_config"
  curl -fL --progress-bar -o "$tmp/pgvector.tar.gz" "$PGVECTOR_URL" || return 1
  tar -xzf "$tmp/pgvector.tar.gz" -C "$tmp" || return 1
  src="$tmp/pgvector-${PGVECTOR_VERSION}"
  # OPTFLAGS="": no -march=native, so it runs on any Apple Silicon Mac.
  # CC and PG_SYSROOT: this Mac's compiler and SDK, not the ones on EDB's
  # build machine that its build files name.
  make -C "$src" PG_CONFIG="$pgc" OPTFLAGS="" \
    CC="$(xcrun -f clang)" PG_SYSROOT="$(xcrun --show-sdk-path)" >"$tmp/pgvector-build.log" 2>&1 \
    || { tail -30 "$tmp/pgvector-build.log" >&2; return 1; }

  # Where this Postgres looks for extensions, relative to its own folder.
  pkglib="$(cd "$("$pgc" --pkglibdir)" && pwd -P)"
  sharedir="$(cd "$("$pgc" --sharedir)" && pwd -P)"
  if [[ "$pkglib" != "$root"/* || "$sharedir" != "$root"/* ]]; then
    echo "pg_config points outside its own folder ($pkglib); can't place pgvector" >&2
    return 1
  fi
  libdest="resources/pgsql/${pkglib#"$root"/}"
  extdest="resources/pgsql/${sharedir#"$root"/}/extension"
  mkdir -p "$libdest" "$extdest" || return 1
  lib="$(find "$src" -maxdepth 1 \( -name 'vector.dylib' -o -name 'vector.so' \) | head -1)"
  [[ -n "$lib" ]] || { echo "pgvector built no library" >&2; return 1; }
  cp "$lib" "$libdest/" || return 1
  if lipo -info "$libdest/$(basename "$lib")" 2>/dev/null | grep -q "Architectures in the fat file"; then
    lipo -thin arm64 "$libdest/$(basename "$lib")" -output "$tmp/vector.thin"
    mv "$tmp/vector.thin" "$libdest/$(basename "$lib")" || return 1
  fi
  cp "$src/vector.control" "$src"/sql/vector--*.sql "$extdest/" || return 1
  echo "$PGVECTOR_VERSION" > resources/pgsql/.pgvector-version
}

if [[ "$(cat resources/pgsql/.pgvector-version 2>/dev/null)" != "$PGVECTOR_VERSION" ]]; then
  if ! build_pgvector; then
    echo "" >&2
    echo "WARNING: pgvector wasn't built. The app still works, but search by meaning" >&2
    echo "and More like this by meaning stay off. Fix the error above and run again." >&2
    echo "" >&2
  fi
fi

for tool in ffmpeg ffprobe; do
  if [[ "$(cat "resources/bin/.$tool-version" 2>/dev/null)" != "$FFMPEG_BUILD" ]]; then
    echo "Downloading ${tool}…"
    curl -fL --progress-bar -o "$tmp/$tool.zip" "$FFMPEG_BASE/$tool.zip"
    unzip -o -q "$tmp/$tool.zip" -d resources/bin
    chmod +x "resources/bin/$tool"
    echo "$FFMPEG_BUILD" > "resources/bin/.$tool-version"
  fi
done

# Downloaded files carry the quarantine flag; signing and running them from
# the bundle should not trip Gatekeeper.
xattr -cr resources 2>/dev/null || true

# Refuse a Postgres that would only run from where its builder installed it.
if command -v otool >/dev/null; then
  if otool -L resources/pgsql/bin/postgres resources/pgsql/bin/pg_dump | grep -q "/Library/PostgreSQL"; then
    echo "Postgres binaries reference an absolute install path; they won't run from the app." >&2
    exit 1
  fi
fi
for f in pgsql/bin/postgres pgsql/bin/initdb pgsql/bin/pg_ctl pgsql/bin/pg_dump pgsql/bin/psql bin/ffmpeg bin/ffprobe; do
  [[ -x "resources/$f" ]] || { echo "Missing resources/$f" >&2; exit 1; }
done
echo "Binaries ready in resources/."
