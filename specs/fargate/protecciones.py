"""Coteja las cohortes con SQL y cada serie HTTP con los contadores del servidor."""
import csv
from pathlib import Path
import sys

root = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent / 'protecciones'


def lines(name):
    return (root / name).read_text().splitlines()


def fields(text):
    return {k: int(v) for k, v in (pair.split('=') for pair in text.split())}


accounting = lines('accounting.log')
assert accounting[:2] == ['0', '0'], 'Diferencias contables o deadlocks'
counts = {(p, hot): int(n) for p, hot, n in csv.reader(accounting[2:], delimiter='|')}
cohorts, audits = {}, {}
for line in lines('pairs.log'):
    if line.startswith('cohort '):
        _, p, rest = line.split(' ', 2)
        cohorts[p] = dict(pair.split('=') for pair in rest.split())
    if line.startswith('audit '):
        _, p, rest = line.split(' ', 2)
        audits[p] = fields(rest)['accepted']

assert cohorts.keys() == audits.keys() == {'p1', 'p2', 'p3', 'p4'}
for p, row in cohorts.items():
    hot, other = int(row['hot_ok']), int(row['other_ok'])
    assert counts.get((p, 't'), 0) == hot and counts.get((p, 'f'), 0) == other
    assert hot + other == audits[p]
    assert int(row['other_n']) == 1600 and int(row['hot_n']) == 6400
    print(p, 'otras', other, 'p99 ms', row['other_p99'], 'caliente', hot)

missing = {'-200': 46, '99999': 50, '1': 10000}
rows = list(csv.reader(lines('pairs.csv')))
expected = {(a, b) for a in ('bounded', 'rolling', 'collect') for b in missing}
assert len(rows) == len(expected) and {(r[0], r[4]) for r in rows} == expected
for row in rows:
    pattern, failures = row[4], int(row[6])
    before, after = map(fields, row[-2:])
    assert row[1:4] == ['get', '1000', '10']
    assert after['ops'] - before['ops'] == int(row[5]) == 10000
    assert after['misses'] - before['misses'] == missing[pattern]
    assert after['err'] - before['err'] == failures
    if pattern == '1':
        # Diez segundos más una ventana parcial en los extremos.
        assert 0 < 10000 - failures <= 66
    print(row[0], 'ausencias', missing[pattern], 'errores', failures)
