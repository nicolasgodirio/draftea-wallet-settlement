#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export ARCH="${ARCH:-$(docker info --format '{{.Architecture}}')}"
case "$ARCH" in aarch64) ARCH=arm64;; x86_64) ARCH=amd64;; esac
out=$(mktemp -d "${TMPDIR:-/tmp}/wallet-fargate.XXXXXXXX")
echo "Resultados de la corrida en $out"
cp *.go *.sh *.sql go.mod go.sum *.py ../../src/{market,proof}.sql "$out/"
cd "$out"
bash run.sh build
for n in c1db762 c1redis762 c1bets762 c1read762 c1pay762; do
 if docker inspect "$n" >/dev/null 2>&1; then echo "$n ya existe";exit 1;fi
done
bash run.sh up > up.log
trap 'bash run.sh down' EXIT
if [[ "${1:-}" = protecciones ]];then
 bash pares.sh
 exit 0
fi
bash run.sh service c1bets762 serve bet-control 5 0
bash run.sh service c1read762 serve get 4 0
bash run.sh app project 25000 1
bash run.sh app load c1bets762 bet 500 5 0 warm
bash web.sh
bash run.sh sql < ranges.sql > seed.log
bash mix.sh > mix.log 2>&1
bash pressure.sh > pressure.log 2>&1
bash heavy.sh heavy > heavy.log 2>&1
bash slots.sh > slots.log 2>&1
bash fallback.sh
bash heavy.sh wide > wide.log 2>&1
for d in postgres heavy slots wide;do
 bash run.sh sql -d "$d" < evidencia.sql > "evidencia-$d.log"
done
python3 comprobar.py .
