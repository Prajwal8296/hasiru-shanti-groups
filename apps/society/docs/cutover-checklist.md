# Member data cutover checklist

Use this for a phased move of member records into the society ERP. Work branch by
branch: one import batch covers exactly one branch and is written in a single
transaction. The operator needs both `import.run` and `member.create`, plus an
assignment to the target branch.

## 1. Export and freeze the source

- [ ] Name the source system, export date and the person who produced the file.
- [ ] Export members for **one branch** only. Record the source row count.
- [ ] Export with these headers (order does not matter, names are trimmed):

  ```text
  memberNo,branchId,groupId,name,guardianName,seniorCitizen,enrollDate,aadhaarOrGst,pan,kycStatus,mobile,status
  ```

- [ ] Confirm every `branchId` is the target branch's UUID and every `memberNo`
      is unique in that branch. `seniorCitizen` is `true`/`false` (`yes`/`no`,
      `1`/`0` are accepted); `enrollDate` is `YYYY-MM-DD`; `kycStatus` is
      `pending`, `verified` or `rejected`; `status` is `active` or `inactive`.
- [ ] Treat the export as sensitive: PAN and Aadhaar/GST are encrypted on write,
      but the CSV itself is plaintext. Keep it off shared drives and do not paste
      it into tickets or chat.
- [ ] Freeze changes in the source for the cutover window, or record a delta
      file to import afterwards.

## 2. Dry run

- [ ] Open `/settings/import` (Settings ▸ Import members) and paste the CSV with
      its header row into **Dry run**. Nothing is written.
- [ ] Check that `valid` equals the source row count. A row with an invalid PAN
      is reported with its row number and `pan` field; it is never skipped.
- [ ] Fix the source file for every reported `row` / `field` / message and run
      the dry run again. Mixed branches are rejected: split the file instead.
- [ ] Ragged rows, duplicate or empty headers, and unterminated quoted fields
      are CSV parse errors and must be corrected before continuing.
- [ ] Save the final clean CSV and its checksum next to the export record.

## 3. Commit

- [ ] Re-paste the final CSV into the import form, enter the file name, tick the
      review confirmation, then choose **Import and audit batch**. The server
      re-validates, re-reads the actor's grants and branch scope, and refuses
      the whole batch if anything is wrong.
- [ ] Record the returned batch id. All members, their `member.create` audit
      entries, the `import_batches` row and its `import.commit` audit entry are
      committed together; a failure rolls everything back.
- [ ] Do not retry a failed batch blindly: check whether it committed first, so
      a retry cannot create duplicate member numbers.

## 4. Reconcile

- [ ] Compare `importedCount` on the batch with the source row count and the
      dry-run `valid` count. They must match.
- [ ] Compare the member list for the branch against the source export (number
      of rows, member numbers, names, enrollment dates, KYC and status).
- [ ] Spot-check PII: confirm the stored PAN/Aadhaar values are ciphertext and
      that no plaintext identifier appears in the audit log.
- [ ] Open the audit log, filter `entityType = importBatch` and the batch id,
      and confirm one `import.commit` entry with the expected actor and branch.
- [ ] Confirm `member.create` audit entries exist for every imported member,
      scoped to the same branch.
- [ ] Record any rejected rows and their resolution in the cutover log.

## 5. Bootstrap a fresh deployment (before the go-live gate)

Run these in order on the target database, from `apps/society`:

- [ ] Production environment must set `DATABASE_SSL=require` and a strong
      `PII_ENCRYPTION_KEY`; never reuse the development fallback for either.
- [ ] `pnpm db:migrate` — apply the ordered migrations. A fresh database has
      **zero users** until the next step.
- [ ] Historical or imported share holdings must be loaded with an
      opening-balance voucher, not the share-purchase form: the form records a
      cash purchase (debits `CASH`, credits `SHARE_CAPITAL`).
- [ ] `SEED_USER_PASSWORD='<strong password>' pnpm db:seed` — the CLI refuses a
      non-empty database and refuses the default `ChangeMe123!` password outside
      development/test. It creates the society, the `KA` branch, the five roles,
      the permission matrix and the first admin (`demo@hasirushanti.in`).
- [ ] `NEW_PASSWORD='<society-owned password>' pnpm db:change-password -- --email demo@hasirushanti.in`
      — rotate the seeded password before anyone signs in. The CLI applies the
      same no-default-password rule.
- [ ] Sign in at `/login`, confirm access, and use **Lock screen** whenever you
      step away from the desk.
- [ ] Configure and **verify** financial rules at `/settings/rules`. Posting and
      reversals are blocked, in the same transaction, until the target branch's
      rules are verified; a later save closes the gate again.

## 6. Go-live gate

- [ ] Bootstrap steps above completed: migrated, seeded, password rotated and
      rules verified.
- [ ] Source freeze confirmed and delta file (if any) imported and reconciled.
- [ ] Finance rules configured **and verified**; money movement stays disabled
      until verification passes.
- [ ] Role matrix reviewed: only the named operators hold `import.run` and
      `member.create`, and their branch assignments are correct.
- [ ] Backup taken immediately before cutover and a restore rehearsed.
- [ ] Named sign-off from the society officer and the operator, with batch id,
      counts and reconciliation evidence attached.
- [ ] Only then switch users from the legacy register to the ERP; keep the
      legacy export read-only for the agreed audit period.
