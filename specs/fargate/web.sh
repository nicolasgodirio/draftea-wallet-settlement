set -eu
run(){ bash run.sh "$@"; }
run app project 25000 1
pair(){
 docker run --rm --network c1lab762 --cpus 1 --memory 2g -e GOMAXPROCS=1 --user 65534 -v "$PWD/app:/app:ro" --entrypoint /app postgres:16-alpine project 4000 16 >> projector.log & a=$!
 run app load c1read762 get "$2" 10 "$3" "$4" >> web.csv & b=$!
 run app load c1bets762 bet "$1" 10 0 "$4" >> web.csv
 wait "$b"; wait "$a"
}
pair 500 1000 0 r1
pair 500 1000 200 r2
pair 500 1000 200 r3
pair 1000 2000 100 r4
pair 2000 4000 200 r5
