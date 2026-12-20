set -eu
cli(){ docker run --rm --network c1lab762 --user 65534 -v "$PWD/app:/app:ro" --entrypoint /app postgres:16-alpine "$@"; }
i=0
for mode in control shield shield control;do
 i=$((i+1))
 cli stress "p$i" 5 1000 8 5000 "$mode" >> pairs.log
done
for x in c1pay762:bounded c1read762:rolling c1bets762:collect;do
 docker run --rm -d --name "${x%:*}" --network c1lab762 --user 65534 --cpus 2 --memory 4g -e GOMAXPROCS=2 -v "$PWD/app:/app:ro" --entrypoint /app postgres:16-alpine serve "${x#*:}" 1 0
done
cli project 25000 1
for miss in -200 99999 1;do
 cli load c1pay762 get 1000 10 "$miss" bounded >> pairs.csv & p=$!
 cli load c1read762 get 1000 10 "$miss" rolling >> pairs.csv & q=$!
 cli load c1bets762 get 1000 10 "$miss" collect >> pairs.csv
 wait "$q"
 wait "$p"
done
bash run.sh sql < verify-money.sql > accounting.log
python3 protecciones.py .
