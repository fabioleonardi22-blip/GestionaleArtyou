# Artyou clean-start and InfinityMundi decommission

## Current scope

This work lives on `qa/infinitymundi-decommission`. It is deliberately separate from `main` and from the import-simulation branch. No production database reset or real import is performed by these changes.

The operational application no longer needs the InfinityMundi import/reconciliation modules, endpoints, menu entries, finance projections, or imported-ledger state. The original 188-row import simulation remains in its separate QA branch as a historical migration test.

## What the clean-start operation will do

After a verified full MySQL backup, the administrator-only `POST /api/clean-start` operation:

- Retains current administrator profiles and their Better Auth accounts. If `BOOTSTRAP_ADMIN_EMAILS` or `BOOTSTRAP_ADMIN_EMAIL` is configured, it acts as an allowlist; otherwise all users already holding an administrator role are retained.
- Removes non-administrator contacts from the application registry and Better Auth.
- Clears memberships, enrollments, attendance, payments, receipts, receipt numbering, expenses, refunds, transfers, membership payments, other movements, checkouts, drafts, outbox items, and webhook events.
- Resets the opening balances in the cash-report settings to zero.
- Preserves courses, lessons, campaigns, document requirements, documents, archives, and audit history. Course teacher assignments are cleared when the assigned teacher account is removed.
- Revokes all active login sessions and clears verification/rate-limit records. Administrators must sign in again after the reset.
- Clears old in-database checkpoints and empties obsolete relational tables left by the former import workflow.
- Writes a new audit entry describing the reset counts.

The operation uses a single state transaction and skips the old in-database checkpoint because the independent encrypted database backup must already have been verified.

## Required backup gate

The Operations page provides a separate **Backup completo MySQL** section:

1. Enter a passphrase of at least 16 characters.
2. Download `artyou-mysql-backup.json`.
3. Store the file and passphrase separately, outside the application.
4. Select that exact file in the verification control and enter the same passphrase.
5. The server decrypts it and compares the stable database snapshot, schema, table prefix, and application revision with the live database. Volatile session, verification, and rate-limit rows are included in the backup but excluded from the comparison because authentication can update them between requests.
6. Only a matching backup enables the reset control. The administrator must type `AZZERA` and confirm the operation.

The export includes MySQL base-table definitions and rows, including authentication accounts and application state. It is compressed and encrypted with AES-256-GCM using a key derived from the passphrase with scrypt. The passphrase is not stored by the application.

**External attachment files are not included in the MySQL backup.** Their metadata remains in the application and the reset deliberately preserves documents and archives; the reset does not delete external blob files.

## Recovery

The CLI restore tool only restores into an empty MySQL database:

```bash
DATABASE_URL="mysql://..." \
BACKUP_PASSPHRASE="your-long-passphrase" \
RESTORE_CONFIRM="RESTORE_TO_EMPTY_DATABASE" \
node scripts/restore-database-backup.mjs /path/to/artyou-mysql-backup.json
```

Alternatively, omit `BACKUP_PASSPHRASE` and enter it interactively. The restore tool refuses to run unless `RESTORE_CONFIRM` has the exact value shown and the target database contains no base tables.

The backup/restore integration test uses a disposable MySQL 8.4 service. It verifies encryption, wrong-passphrase rejection, snapshot matching, binary/JSON/date values, generated columns, and restoration into a separate empty database.

## Safety boundaries

- Never merge this branch into `main` until the full suite, backup integration job, and operational review are green.
- Never run the reset against Production until the administrator has downloaded and verified the encrypted backup and confirmed the retained administrator list.
- The reset endpoint is disabled in consultation-only mode and for test accounts.
- The original import fixture and import regression tests remain isolated in `qa/infinitymundi-import-simulation`; they are not shipped as an operational integration.
