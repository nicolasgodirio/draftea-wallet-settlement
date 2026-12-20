set -eu
docker run --rm -d --name c1pay762 --network c1lab762 --user 65534 --cpus 2 --memory 4g -e GOMAXPROCS=2 -v "$PWD/app:/app:ro" --entrypoint /app postgres:16-alpine serve bounded 1 0
bash run.sh app project 25000 1
for miss in 200 -200 1; do
 docker run --rm --network c1lab762 --user 65534 -v "$PWD/app:/app:ro" --entrypoint /app postgres:16-alpine load c1pay762 get 1000 10 "$miss" "limit$miss" >> fallback.csv
done
