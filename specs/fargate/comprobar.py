"""Validar evidencia del laboratorio. Usar python3 comprobar.py [directorio]."""
from pathlib import Path
import sys

root = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent / 'resultados'


def lines(filename):
    return (root / filename).read_text().splitlines()


for db in ('postgres', 'heavy', 'wide', 'slots'):
    data, errors = lines('evidencia-' + db + '.log')
    n, stamps, t95, t100, n60, n300 = map(float, data.split('|'))
    assert n == stamps == n60 == n300 == (25000 if db == 'slots' else 500000)
    assert errors == '0' and 0 < t95 <= 60 and t95 <= t100 <= 300
    log = lines(('mix' if db == 'postgres' else db) + '.log')
    workers = [dict(part.split('=') for part in row.split()[1:])
               for row in log if row.startswith('worker ')]
    assert len(workers) == (1 if db == 'slots' else 3)
    assert sum(int(w['paid']) for w in workers) + 37 == n
    assert sum(int(w['dup']) for w in workers) == 37
    assert sum(int(w['done']) for w in workers) == n / 100
    assert log[-7:-4] == ['stale', f'{int(n)}|{int(2*n)}|0', '0']
    assert log[-3:] == [f'1|{int(n)}', '0', '0']
    print(db, int(n), t95, t100)

for db in ['heavy', 'wide']:
    log = lines(db + '-bets.log')
    rows = [s.split(',') for s in log if s.startswith('sim,')]
    ok = sum(int(row[6]) for row in rows)
    fail = sum(int(row[7]) for row in rows)
    assert len(rows) == 2 and ok + fail == 720000
    assert any(('accepted=' + str(ok) + ' ') in s for s in log)
    print(db, ok, fail, 'supera el control de 360 fallos' if fail > 360 else 'dentro del control')

for filename, expected in [('web.csv', 10), ('mixed-bet.csv', 1),
                           ('mixed-get.csv', 1), ('fallback.csv', 3)]:
    rows = [s.split(',') for s in lines(filename)]
    assert len(rows) == expected
    assert all(int(r[5]) == int(r[2]) * int(r[3]) for r in rows)
    print(filename, sum(int(r[5]) for r in rows), sum(int(r[6]) for r in rows))

# Las desconexiones pueden causar resultados ambiguos. Comparar por separado.
pressure = lines('pressure.log')
for tag in ('p1', 'p2', 'p3', 'p4', 'p5b', 'p6', 'p7', 'p8'):
    rows = [s.split(',') for s in pressure if s.startswith(tag + ',')]
    assert len(rows) == 2
    attempts = sum(int(r[6]) + int(r[7]) for r in rows)
    assert attempts == 8 * int(rows[0][4])
    if tag == 'p7' and (root / "hot-reset.log").is_file():
        accepted = sum(int(r[6]) for r in rows)
        assert sum(int(s.split('|')[1]) for s in lines('hot-reset.log')[:2]) == accepted
