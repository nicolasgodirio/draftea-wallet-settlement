set -eu
probe(){ docker run --rm --network c1lab762 --user 65534 -v "$PWD/app:/app:ro" --entrypoint /app postgres:16-alpine stress "$@"; }
probe p1 2 12000 8 0 flat
probe p2 5 12000 8 0 flat
probe p3 10 12000 8 0 flat
probe p4 5 1000 8 5000 zone
probe p5b 5 1000 8 5000 reset
probe p6 5 1000 8 5000 warm
probe p7 5 1000 8 5000 hot
probe p8 5 1000 8 5000 flat
bash run.sh sql < verify.sql
bash run.sh sql -c "select wallet_id=2,count(*) from decision where intent like 'p7:%' group by 1 order by 1; select count(*) from decision where intent like 'p5b:%' and outcome='accepted';" > hot-reset.log
