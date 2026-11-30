// Tabelle dei promemoria di pagamento (solo CREATE IF NOT EXISTS; eseguite da migrate.js).
const BIN = "CHARACTER SET utf8mb4 COLLATE utf8mb4_bin";
const OPTIONS = "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";
export const REMINDER_TABLES = [
  "ag_payment_reminder_settings",
  "ag_payment_reminders",
  "ag_payment_reminder_attempts",
  "ag_payment_reminder_audit",
];
export const REMINDER_DDL = [
  `CREATE TABLE IF NOT EXISTS ag_payment_reminder_settings (
    enrollment_id VARCHAR(64) ${BIN} NOT NULL PRIMARY KEY,
    auto_enabled TINYINT(1) NOT NULL,
    updated_by VARCHAR(191) NOT NULL,
    updated_source VARCHAR(32) NOT NULL,
    updated_at DATETIME(3) NOT NULL
  ) ${OPTIONS}`,
  `CREATE TABLE IF NOT EXISTS ag_payment_reminders (
    id CHAR(36) NOT NULL PRIMARY KEY,
    idempotency_key VARCHAR(255) ${BIN} NOT NULL,
    enrollment_id VARCHAR(64) ${BIN} NOT NULL,
    user_id VARCHAR(64) ${BIN} NULL,
    period CHAR(7) NOT NULL,
    slot VARCHAR(16) NOT NULL,
    trigger_kind VARCHAR(16) NOT NULL,
    delivery_mode VARCHAR(16) NOT NULL,
    status VARCHAR(24) NOT NULL,
    status_reason VARCHAR(255) NULL,
    amount_cents INT NULL,
    recipient_masked VARCHAR(191) NULL,
    claim_token CHAR(36) NULL,
    claimed_at DATETIME(3) NULL,
    attempt_count INT NOT NULL DEFAULT 0,
    provider_id VARCHAR(191) NULL,
    actor VARCHAR(191) NOT NULL,
    source VARCHAR(32) NOT NULL,
    scheduled_for DATE NULL,
    created_at DATETIME(3) NOT NULL,
    updated_at DATETIME(3) NOT NULL,
    completed_at DATETIME(3) NULL,
    UNIQUE KEY uq_payment_reminder_key (idempotency_key),
    KEY idx_payment_reminder_enrollment (enrollment_id, created_at),
    KEY idx_payment_reminder_status (status, updated_at)
  ) ${OPTIONS}`,
  `CREATE TABLE IF NOT EXISTS ag_payment_reminder_attempts (
    id CHAR(36) NOT NULL PRIMARY KEY,
    reminder_id CHAR(36) NOT NULL,
    attempt_no INT NOT NULL,
    delivery_mode VARCHAR(16) NOT NULL,
    outcome VARCHAR(24) NOT NULL,
    provider_id VARCHAR(191) NULL,
    provider_http_status INT NULL,
    note VARCHAR(255) NULL,
    actor VARCHAR(191) NOT NULL,
    source VARCHAR(32) NOT NULL,
    started_at DATETIME(3) NOT NULL,
    finished_at DATETIME(3) NULL,
    UNIQUE KEY uq_payment_reminder_attempt (reminder_id, attempt_no)
  ) ${OPTIONS}`,
  `CREATE TABLE IF NOT EXISTS ag_payment_reminder_audit (
    id CHAR(36) NOT NULL PRIMARY KEY,
    enrollment_id VARCHAR(64) ${BIN} NOT NULL,
    event VARCHAR(32) NOT NULL,
    detail VARCHAR(255) NULL,
    actor VARCHAR(191) NOT NULL,
    source VARCHAR(32) NOT NULL,
    created_at DATETIME(3) NOT NULL,
    KEY idx_payment_reminder_audit (enrollment_id, created_at)
  ) ${OPTIONS}`,
];
