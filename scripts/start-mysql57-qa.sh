#!/usr/bin/env bash
# Disposable Linux CI database. Bound to the local runner only.
set -euo pipefail
docker run -d --name mooncci-audit-db -p 127.0.0.1:33079:3306 \
  -e MYSQL_ALLOW_EMPTY_PASSWORD=1 -e MYSQL_ROOT_HOST=% -e TZ=Asia/Shanghai \
  mysql:5.7.40@sha256:bd0fb5a175fc225ce9c2c4357c0f532bda1413e0b8555a157770f92daa5a89e0 \
  --character-set-server=utf8mb4 --collation-server=utf8mb4_general_ci \
  --sql-mode=STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION --innodb-strict-mode=ON \
  --transaction-isolation=REPEATABLE-READ --lower-case-table-names=0 \
  --max-allowed-packet=1073741824 --server-id=1 \
  --log-bin=mysql-bin --binlog-format=MIXED --expire-logs-days=10
for attempt in {1..90}; do
  if [ "$(docker inspect --format '{{.State.Running}}' mooncci-audit-db)" != true ]; then
    docker logs mooncci-audit-db
    exit 1
  fi
  if node -e "require('./server/node_modules/mysql2/promise').createConnection({host:'127.0.0.1',port:33079,user:'root',connectTimeout:1500}).then(c=>c.end()).catch(()=>process.exitCode=1)"; then
    docker exec mooncci-audit-db mysql -NB -e 'SELECT @@version, @@sql_mode, @@collation_server, @@tx_isolation, @@lower_case_table_names, @@time_zone'
    break
  fi
  if [ "$attempt" = 90 ]; then docker logs mooncci-audit-db; exit 1; fi
  sleep 2
done
