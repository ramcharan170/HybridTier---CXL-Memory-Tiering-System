#!/usr/bin/env sh
set -eu
cd -- "$(dirname -- "$0")"
command -v python3 >/dev/null && python3 -c 'import sys; assert sys.version_info >= (3, 10)' ||
    { echo 'Install Python 3.10 or newer, including venv.' >&2; exit 1; }
command -v "${CXX:-g++}" >/dev/null ||
    { echo 'Install a C++17 compiler or set CXX.' >&2; exit 1; }
mkdir -p build
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
"${CXX:-g++}" -std=c++17 -O2 -Wall -Wextra core/main.cpp -o build/hybridtier
"${CXX:-g++}" -std=c++17 -O2 -Wall -Wextra tests/bloom_test.cpp -o build/bloom_test
build/bloom_test
.venv/bin/python -m unittest discover -s tests -v
echo 'Setup complete. Run sh run.sh and open http://127.0.0.1:5000'

