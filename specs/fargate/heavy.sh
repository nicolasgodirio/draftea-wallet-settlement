set -eu
# Ejecutar en una instancia de laboratorio nueva con un nombre de base aún sin usar.
name=${1:-heavy}
if [[ "$name" != heavy && "$name" != wide ]]; then exit 2; fi
per=5
if [[ "$name" = wide ]]; then per=10;fi
run(){ bash run.sh "$@"; }
limited(){ docker run --rm --network c1lab762 --cpus 2 --memory 4g -e GOMAXPROCS=2 -e PGDATABASE="$name" --user 65534 -v "$PWD/app:/app:ro" --entrypoint /app postgres:16-alpine "$@"; }
run sql -c "CREATE DATABASE $name"
cat market.sql proof.sql init.sql ranges.sql | run sql -d "$name" > "$name-seed.log"
docker run --rm --network c1lab762 -e PGDATABASE="$name" --user 65534 -v "$PWD/app:/app:ro" --entrypoint /app postgres:16-alpine stress sim "$per" 12000 60 0 flat > "$name-bets.log" 2>&1 & driver=$!
pids=()
for w in 1 2 3; do limited work 10 > "$name-worker-$w.log" 2>&1 & pids+=($!); done
sleep 2
run sql -d "$name" -c "select now(),wal_bytes from pg_stat_wal"
limited victim 1 || test $? = 137
for pid in "${pids[@]}" "$driver"; do wait "$pid";done
cat "$name"-worker-*.log
run sql -d "$name" -c "select now(),wal_bytes from pg_stat_wal"
run sql -d "$name" < verify.sql
