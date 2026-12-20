set -eu
run(){ bash run.sh "$@"; }
slot(){ docker run --rm --network c1lab762 --cpus 2 --memory 4g -e GOMAXPROCS=2 -e PGDATABASE=slots --user 65534 -v "$PWD/app:/app:ro" --entrypoint /app postgres:16-alpine "$@"; }
run sql -c "CREATE DATABASE slots"
(cat market.sql proof.sql init.sql; sed -e 's/500000/25000/g' -e 's/+20,/+1,/g' -e 's/-20,/-1,/g' -e 's/held+20 /held+1 /g' ranges.sql) | run sql -d slots > slots-seed.log
slot work 10 5000 > slots-worker.log 2>&1 & worker=$!
sleep 1
slot victim 1 0 250 || test $? = 137
wait "$worker"
cat slots-worker.log
run sql -d slots < verify.sql
