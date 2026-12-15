-- GatPay schema. All money columns are integers in the smallest currency unit (paise).
-- All timestamps are stored in UTC.

CREATE TABLE IF NOT EXISTS merchants (
  id                 BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  public_id          VARCHAR(32)  NOT NULL UNIQUE,
  name               VARCHAR(120) NOT NULL,
  business_name      VARCHAR(160) NOT NULL,
  email              VARCHAR(190) NOT NULL UNIQUE,
  mobile             VARCHAR(20)  NULL,
  status             ENUM('pending','active','suspended') NOT NULL DEFAULT 'pending',
  fee_bps            INT UNSIGNED NOT NULL DEFAULT 200,          -- platform fee, basis points (200 = 2%)
  linked_account_id  VARCHAR(40)  NULL,                          -- Razorpay Route linked account (acc_...)
  webhook_url        VARCHAR(500) NULL,
  webhook_secret     VARCHAR(64)  NOT NULL,
  created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS users (
  id             BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  merchant_id    BIGINT UNSIGNED NULL,
  name           VARCHAR(120) NOT NULL,
  email          VARCHAR(190) NOT NULL UNIQUE,
  password_hash  VARCHAR(100) NOT NULL,
  role           ENUM('admin','merchant') NOT NULL DEFAULT 'merchant',
  last_login_at  DATETIME NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_users_merchant FOREIGN KEY (merchant_id) REFERENCES merchants(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS api_keys (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  merchant_id   BIGINT UNSIGNED NOT NULL,
  key_id        VARCHAR(40) NOT NULL UNIQUE,
  secret_hash   CHAR(64)    NOT NULL,
  mode          ENUM('test','live') NOT NULL,
  last_used_at  DATETIME NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at    DATETIME NULL,
  CONSTRAINT fk_keys_merchant FOREIGN KEY (merchant_id) REFERENCES merchants(id),
  INDEX idx_keys_merchant (merchant_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS orders (
  id                 BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  public_id          VARCHAR(32)  NOT NULL UNIQUE,
  merchant_id        BIGINT UNSIGNED NOT NULL,
  mode               ENUM('test','live') NOT NULL,
  amount             BIGINT UNSIGNED NOT NULL,
  amount_paid        BIGINT UNSIGNED NOT NULL DEFAULT 0,
  currency           CHAR(3) NOT NULL DEFAULT 'INR',
  platform_fee       BIGINT UNSIGNED NOT NULL DEFAULT 0,
  receipt            VARCHAR(40)  NULL,
  description        VARCHAR(255) NULL,
  notes              JSON NULL,
  callback_url       VARCHAR(500) NULL,
  customer_name      VARCHAR(120) NULL,
  customer_email     VARCHAR(190) NULL,
  customer_contact   VARCHAR(20)  NULL,
  status             ENUM('created','attempted','paid') NOT NULL DEFAULT 'created',
  provider_order_id  VARCHAR(40)  NOT NULL UNIQUE,
  linked_account_id  VARCHAR(40)  NULL,
  created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_orders_merchant FOREIGN KEY (merchant_id) REFERENCES merchants(id),
  INDEX idx_orders_merchant_created (merchant_id, created_at),
  INDEX idx_orders_status_updated (status, updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS payments (
  id                   BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  public_id            VARCHAR(32) NOT NULL UNIQUE,
  merchant_id          BIGINT UNSIGNED NOT NULL,
  order_id             BIGINT UNSIGNED NOT NULL,
  provider_payment_id  VARCHAR(40) NOT NULL UNIQUE,
  amount               BIGINT UNSIGNED NOT NULL,
  currency             CHAR(3) NOT NULL,
  status               ENUM('created','authorized','captured','failed','refunded') NOT NULL,
  method               VARCHAR(30)  NULL,
  method_detail        VARCHAR(120) NULL,
  email                VARCHAR(190) NULL,
  contact              VARCHAR(30)  NULL,
  amount_refunded      BIGINT UNSIGNED NOT NULL DEFAULT 0,
  refund_status        ENUM('partial','full') NULL,
  provider_fee         BIGINT UNSIGNED NULL,
  provider_tax         BIGINT UNSIGNED NULL,
  platform_fee         BIGINT UNSIGNED NOT NULL DEFAULT 0,
  error_code           VARCHAR(60)  NULL,
  error_description    VARCHAR(255) NULL,
  captured_at          DATETIME NULL,
  created_at           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_payments_merchant FOREIGN KEY (merchant_id) REFERENCES merchants(id),
  CONSTRAINT fk_payments_order FOREIGN KEY (order_id) REFERENCES orders(id),
  INDEX idx_payments_merchant_created (merchant_id, created_at),
  INDEX idx_payments_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS refunds (
  id                  BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  public_id           VARCHAR(32) NOT NULL UNIQUE,
  merchant_id         BIGINT UNSIGNED NOT NULL,
  payment_id          BIGINT UNSIGNED NOT NULL,
  provider_refund_id  VARCHAR(40) NULL UNIQUE,
  amount              BIGINT UNSIGNED NOT NULL,
  currency            CHAR(3) NOT NULL,
  status              ENUM('pending','processed','failed') NOT NULL DEFAULT 'pending',
  notes               JSON NULL,
  failure_reason      VARCHAR(255) NULL,
  created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_refunds_merchant FOREIGN KEY (merchant_id) REFERENCES merchants(id),
  CONSTRAINT fk_refunds_payment FOREIGN KEY (payment_id) REFERENCES payments(id),
  INDEX idx_refunds_merchant_created (merchant_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Inbound webhooks from Razorpay, kept for idempotency and audit.
CREATE TABLE IF NOT EXISTS provider_events (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id      VARCHAR(80) NOT NULL UNIQUE,
  event         VARCHAR(64) NOT NULL,
  payload       JSON NOT NULL,
  received_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  processed_at  DATETIME NULL,
  error         VARCHAR(255) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Outbound webhooks to merchants (transactional outbox).
CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id                BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  public_id         VARCHAR(32) NOT NULL UNIQUE,
  merchant_id       BIGINT UNSIGNED NOT NULL,
  event             VARCHAR(64) NOT NULL,
  payload           JSON NOT NULL,
  status            ENUM('pending','delivered','failed') NOT NULL DEFAULT 'pending',
  attempts          INT UNSIGNED NOT NULL DEFAULT 0,
  next_attempt_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_status_code  INT NULL,
  last_error        VARCHAR(255) NULL,
  delivered_at      DATETIME NULL,
  created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_deliveries_merchant FOREIGN KEY (merchant_id) REFERENCES merchants(id),
  INDEX idx_deliveries_due (status, next_attempt_at),
  INDEX idx_deliveries_merchant (merchant_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS audit_logs (
  id             BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  actor_user_id  BIGINT UNSIGNED NULL,
  merchant_id    BIGINT UNSIGNED NULL,
  action         VARCHAR(64) NOT NULL,
  details        JSON NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_audit_merchant (merchant_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
