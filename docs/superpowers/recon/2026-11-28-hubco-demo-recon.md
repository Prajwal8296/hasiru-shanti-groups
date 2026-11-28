# Hubco society demo — reconnaissance notes

**Date:** 2026-11-28 · **Target:** https://society.hubco.in · **Access:** supplied demo credentials (demo@hubco.in / 123456), logged in successfully.
**Screenshot:** `hubco-dashboard.jpeg` (dashboard, logged in as "Demo / MD").

## Stack fingerprint

- Ruby on Rails (CSRF `authenticity_token`, `/assets/*-digest.{js,css}`, Devise-style `new_user` login form).
- `application-*.js` (≈1.0 MB) and `admin-*.js` (≈260 KB) — jQuery/AdminLTE-era client code; business logic is server-rendered, not in the bundle.
- PWA manifest / service worker; theme colour `#1f3a5f`; Google Analytics ID `G-93BPWY9ZBD`.
- Footer: "Powered by Hubco.in — v6.1 (secured)", copyright 2018–26.
- Title/brand: "Hashiru Shanthi Credit co operative society LTD".

## Demo data observed

Branches: ALL, LDC, Ahmedabad, kurla West, New Mumbai, ANUPPUR, Madhya Pradesh, Mumbai, chickballapur, jabalpur, Pakuahat 01, gondia, Test Ahmedabad, KA (working branch KA).
Dashboard counts: 13 branches, 2 member service centers, 1/1 group, 3 promoters, 50/50 members.
Balances: loan outstanding 68,272.83; total FD/MIS & RD/DD 430,000.00; company bank/cash 0.00.
Features marked PAID or NEW in the menu; several services "Disabled" (SMS, wallet, verification, mail).

## Route inventory (~250 links captured from the logged-in shell)

### Auth / shell
`/login`, `/logout`, `/account`, `/lockscreen`, `/search`, `/`, `/dashboard` and `/dashboard/{portfolio,loan-collection,deposits-collection,loan-due,deposit-due,future-loan-collection,notification}`, `/policy-list`, `/bank-details`, `/services/money-transfer-within-bank`

### Company / master
`/company/{profile,branches,promoters,share-holdings,directors,encumbered-deposits,bank-accounts,account-number-sequences}`

### Users / groups
`/user-management/{roles,users}`, `/collection-centers`, `/groups`

### Members
`/members`, `/minors`, `/share-holdings`, `/share-certificates`, `/share-transfer-history`, `/form-15-gh`

### Savings / deposits
`/saving/{settings,accounts}`, `/fixed-deposit/{settings,calculator,accounts,mis-accounts}`, `/recurring-deposit/{settings,calculator,accounts,daily-deposit-accounts}`, `/passbooks`, `/multi-collection`

### Loans (each product: settings, calculator, applications, disbursements, accounts)
`/other-loan/*` (business), `/deposit-loan/*` (against deposit), `/property-loan/*` plus `/property-loan/loan-items`, `/gold-loan/*` plus `/gold-loan/gold-items/overview`

### Approvals
`/approvals/{accounting-vouchers,loans,accounts,transactions,reverse-transactions,non-compliances,loan-closures,deposit-closures,share-transfer-approvals,share-surrender-approvals,within-bank-transfer,re-schedule-loan,print-report-approvals}`

### Payments / transfers
`/payment-notifications`, `/payment-payments`, `/fund-transfer`, `/within-bank/{beneficiaries,fund-transfer-history}`

### Accounting
`/accounting/{tree,vendors,groups/assets,accounts/assets,entries,entries/new,day-book,trial-balance/assets,profit-and-loss,income-statement,balance-sheet}`

### Vouchers / daily collection / business reports
`/business-reports/{fy-reports,agent-report,branch-report,maturity-report,loan-report}`, `/daily-collections`, `/daily-collections/{approvals,reports,reports/transactions,active-users,associates-collection-limit}`, `/sms-scheduler`

### Printing
`/print-documents/{share-certificates,saving-passbook,saving-statement,fd-bond,fd-passbook,fd-receipt,rd-bond,recurring-passbook,rd-statement,rd-receipt,dd-receipt,loan-passbook,transaction-receipt,daybook,agent-report-print,employee-salary-slip,interest-certificate,letter-head,collection-report}`, `/print-reports`, `/print-templates`, `/printer-settings`

### Associates / commission
`/agent-ranks`, `/commission-charts`, `/agents`, `/commissions`

### Reports
`/reports/{members,share-holdings,share-transfer-histories,savings,fd-accounts,mis-accounts,rd-accounts,dd-accounts,loan-accounts,fy-loan-accounts,future-collections,loan-collection-report,gold-loan-accounts,property-loan-accounts,deposit-loan-accounts,other-loan-accounts,transactions,emis,rd-installments,deposits-balance-report,loan-balance-report,loan-accrued-interest-report,groups-report,tds-report,attendance-report,loan-portfolio-report,loan-disbursement-report}`

### Download reports
`/download-reports`, `/download-reports/{ndh-3-report,ndh-4-report,transactions-report,loan-future-demand-report,loan-payment-collected-report,loan-closer-report,crar-report,loan-insurance-report,npa-classification-report,loan-applications-report,member-deposits-report,member-loans-report,inactive-members-report,gst-report,new-transactions-report,member-transactions-report,apr-amortisation-report,deposit-interest-report,form-g-report}`

### HR / legal / records
`/hr-management/{employees,attendance,salary}`, `/legal-records/settings`, `/legal-records`, `/records/{pdc-records,document-records,bank-account-records,witness-records}`

### Settings / logs
`/software/{sms-settings,sms-setting,internet-banking-settings,account-number-sequences,alerts,master-settings,form-field-settings,app-support-page,gold-rate-calendar,event-calendar,delete-logs,login-histories,location-histories,user-activities,consents,audit-trails,agreements/company-agreement}`, `/sms-history`, `/mail-history`, `/comment-history`, `/software/gold-rate-calendar/new?date=...`

### Paid / add-on modules
`/enach/{settings,subscriptions,transaction-history}`, `/bbps/{settings,transaction-history}`, `/payloads/settings`, `/payloads`, `/verification-suite/{settings,history}`, `/esign-agreements/{settings,physical-sign}` + `/esign-agreements`, `/cibil-reports/{settings,sftp-transfer-logs}` + `/cibil-reports`, `/cibil-histories`, `/cibil-tudf-reports`, `/credit-scores`, `/ckyc-reports/{settings,ckyc-histories}` + `/ckyc-reports`, `/insurance-policy/{settings,insurance-report}` + `/insurance-policy`, `/lenders`, `/lender-transactions`, `/lenders/download-reports`, `/caller-settings/{settings,history}`, `/legal-records/*`

### Other
`/policies`, `/other-charges`, `/other-charges/download-report`, `/appointments`, `/notice-boards`, `/shop-now`, `/hr-management/attendance/new?...`, `/software/alerts`

## Screen samples reviewed
- Login page, dashboard, `/members` list (columns: group, member no., branch, name, F/H name, senior citizen, enroll date, Aadhaar/GST, PAN, KYC status, mobile, loans, deposits, status, actions; "Showing 1–30 of 50 members").
- All workflows are server-rendered Rails CRUD with list/search/filter/actions patterns.

## Evidence limits
Only the live UI was observed. No server source, schema, business-rule constants, or export formats were available. No conclusion about actual interest/penalty/accounting rules can be drawn from this recon.
