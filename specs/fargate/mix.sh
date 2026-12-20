set -eu
run(){ bash run.sh "$@"; }
limited(){ docker run --rm --network c1lab762 --cpus "$1" --memory "$2" -e GOMAXPROCS="$1" --user 65534 -v "$PWD/app:/app:ro" --entrypoint /app postgres:16-alpine "${@:3}"; }
run app project 25000 1
limited 1 2g project 4000 76 > mixed-project.log & proj=$!
run app load c1read762 get 1000 70 200 mixed > mixed-get.csv & get=$!
run app load c1bets762 bet 500 70 0 mixed > mixed-bet.csv & bet=$!
sleep 3
pids=()
for w in 1 2 3; do limited 2 4g work 10 > "worker-$w.log" 2>&1 & pids+=($!); done
sleep 2
run sql -c "select now(),wal_bytes from pg_stat_wal"
limited 2 4g victim 1 || test $? = 137
for pid in "${pids[@]}" "$get" "$bet" "$proj"; do wait "$pid";done
cat worker-*.log
run sql -c "select now(),wal_bytes from pg_stat_wal"
run sql < verify.sql
