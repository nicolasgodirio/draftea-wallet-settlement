#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
net=c1lab762
pg=postgres:16-alpine
case "$1" in
 build) GOOS=linux GOARCH="${ARCH:-arm64}" CGO_ENABLED=0 go build -o app . ;;
 up)
 docker network create --internal "$net"
 docker run -d --rm --network "$net" --name c1db762 --network-alias db -e POSTGRES_HOST_AUTH_METHOD=trust --shm-size=512m "$pg" -c max_connections=230 -c shared_buffers=384MB -c max_wal_size=3GB -c checkpoint_timeout=15min -c wal_level=logical -c track_commit_timestamp=on -c log_min_messages=warning
 docker run -d --rm --network "$net" --name c1redis762 --network-alias cache redis:7.2-alpine redis-server --save '' --appendonly no
 for i in {1..40}; do if docker exec c1db762 pg_isready -h localhost -U postgres >/dev/null; then break; fi; sleep 1; done
 docker exec -i c1db762 psql -X -U postgres -v ON_ERROR_STOP=1 < <(cat market.sql proof.sql init.sql)
 docker exec c1redis762 redis-cli info server |head -3
 ;;
 sql) shift; docker exec -i c1db762 psql -U postgres -X -v ON_ERROR_STOP=1 -At "$@" ;;
 app) shift; docker run --rm --network "$net" --user 65534 -v "$PWD/app:/app:ro" --entrypoint /app "$pg" "$@" ;;
 service) shift; name=$1; shift; docker run --rm -d --name "$name" --network "$net" --user 65534 --cpus 2 --memory 4g -e GOMAXPROCS=2 -v "$PWD/app:/app:ro" --entrypoint /app "$pg" "$@" ;;
 down) for n in c1bets762 c1read762 c1pay762 c1db762 c1redis762; do if docker inspect "$n" >/dev/null 2>&1; then docker stop -t 3 "$n"; fi; done; docker network rm "$net" ;;
esac
