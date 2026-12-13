-- Epoch milliseconds avoid server/session timezone ambiguity. No raw URLs or credentials.
CREATE TABLE IF NOT EXISTS security_requests (
  id BINARY(16) PRIMARY KEY,
  at_ms BIGINT UNSIGNED NOT NULL,
  route VARCHAR(48) NOT NULL,
  status SMALLINT UNSIGNED NOT NULL,
  duration_ms INT UNSIGNED NOT NULL,
  source VARCHAR(12) NOT NULL,
  ip VARBINARY(16) NULL,
  policy VARCHAR(20) NULL,
  KEY request_window (at_ms, status, duration_ms),
  KEY request_newest (at_ms, id),
  KEY request_status (status, at_ms),
  KEY request_ip (ip, at_ms),
  KEY request_route (route, at_ms)
) ENGINE=InnoDB DEFAULT CHARSET=ascii;

CREATE TABLE IF NOT EXISTS security_logins (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  at_ms BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NULL,
  provider VARCHAR(16) NOT NULL,
  result VARCHAR(16) NOT NULL,
  ip VARBINARY(16) NULL,
  KEY login_ip (ip, at_ms),
  KEY login_window (at_ms, result)
) ENGINE=InnoDB DEFAULT CHARSET=ascii;

CREATE TABLE IF NOT EXISTS security_import (
  slot TINYINT UNSIGNED PRIMARY KEY,
  file_id VARCHAR(64) NOT NULL,
  byte_offset BIGINT UNSIGNED NOT NULL,
  backlog BIGINT UNSIGNED NOT NULL,
  updated_ms BIGINT UNSIGNED NOT NULL,
  rejected BIGINT UNSIGNED NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=ascii;

-- Five-minute counters contain no address, account ID, request ID or route.
CREATE TABLE IF NOT EXISTS security_buckets (
  at_ms BIGINT UNSIGNED NOT NULL,
  status SMALLINT UNSIGNED NOT NULL,
  source VARCHAR(12) NOT NULL,
  n BIGINT UNSIGNED NOT NULL,
  identified BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (at_ms,status,source)
) ENGINE=InnoDB DEFAULT CHARSET=ascii;

-- Two bounded producer records. No visitor or account identifiers.
CREATE TABLE IF NOT EXISTS security_health (
  stream VARCHAR(12) PRIMARY KEY,
  since_ms BIGINT UNSIGNED NOT NULL,
  checked_ms BIGINT UNSIGNED NOT NULL,
  fault_ms BIGINT UNSIGNED NOT NULL,
  active TINYINT UNSIGNED NOT NULL,
  boot_ms BIGINT UNSIGNED NOT NULL,
  losses BIGINT UNSIGNED NOT NULL,
  total_lost BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=ascii;
