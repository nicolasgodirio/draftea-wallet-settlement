SELECT version(),current_setting('fsync'),current_setting('synchronous_commit');
INSERT INTO wallet SELECT i,100000000,0,1 FROM generate_series(2,50001) i;
INSERT INTO journal SELECT id,1,'seed'||id,'cash','available',available,-1 FROM wallet WHERE id>1;
