#!/usr/bin/env bash
# Downloads the programs the Mac app carries: Postgres 17 (with pg_dump and
# psql, which backups need) and ffmpeg/ffprobe. Cached in resources/; run
# again after changing a version below. Runs on the Mac (uses lipo, ditto).
set -euo pipefail

PG_VERSION="17.12-1"
# EnterpriseDB's macOS binaries: relocatable (libraries load from
# @loader_path/../lib), and unlike the embedded-postgres packages they
# include pg_dump and psql.
PG_URL="https://get.enterprisedb.com/postgresql/postgresql-${PG_VERSION}-osx-binaries.zip"
# Static arm64 builds, pinned so a rebuild gets the same ffmpeg.
FFMPEG_BUILD="1795207104_9.1"
FFMPEG_BASE="https://ffmpeg.martin-riedl.de/download/macos/arm64/${FFMPEG_BUILD}"

cd "$(dirname "$0")/.."
mkdir -p resources/bin
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

if [[ "$(cat resources/pgsql/VERSION 2>/dev/null)" != "$PG_VERSION" ]]; then
  echo "Downloading Postgres ${PG_VERSION}…"
  curl -fL --progress-bar -o "$tmp/pg.zip" "$PG_URL"
  rm -rf resources/pgsql
  # Only the server and its tools: the zip also carries pgAdmin and
  # StackBuilder, several hundred MB the app has no use for.
  unzip -q "$tmp/pg.zip" 'pgsql/bin/*' 'pgsql/lib/*' 'pgsql/share/*' -d resources
  rm -rf resources/pgsql/lib/*.a resources/pgsql/lib/pgxs resources/pgsql/share/doc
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
