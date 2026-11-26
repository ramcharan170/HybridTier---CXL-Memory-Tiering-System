#!/usr/bin/env sh
set -eu
cd -- "$(dirname -- "$0")"
[ -x .venv/bin/python ] && [ -x build/hybridtier ] ||
    { echo 'Run sh setup.sh first.' >&2; exit 1; }
exec .venv/bin/python backend/app.py

