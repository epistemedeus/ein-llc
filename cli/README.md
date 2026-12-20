# EIN.LLC CLI

`ein-llc@0.2.3`. The installed command is `ein-llc`. The service is at https://ein.llc.
Node >= 22.12, ESM, no registry dependencies. POSIX only (Linux qualified; macOS untested; Windows unsupported: owner-only file modes are required). License: MIT, "Copyright (c) 2026 EIN.LLC / Epistemedeus", the same notice as the reused tool packages (see License below).

Look up a country route and its sources, get Form 5472 deadlines, or read an application's status and saved quote. Reads use a single JSON line by default. For writes (`assess`, `prepare`, `task resume`), review the preview and pass `--yes` or `--confirm-effect <effect>` to dispatch.

```sh
ein-llc corridor --country MA --goal google_play --locale ar --json
ein-llc 5472-deadline --formation-state WY --formation-date 2025-12-01 --reportable-transactions yes --json
EIN_AGENT_GRANT_FILE=./grant.txt ein-llc status --application-id "$APPLICATION_ID" --retries 2 --json
EIN_AGENT_GRANT_FILE=./grant.txt ein-llc quote --application-id "$APPLICATION_ID" --json
```

`corridor` returns the API's language, source links and available offers. `5472-deadline` uses the foreign-owned single-member LLC case and returns the API's obligations and IRS attribution. Use `compliance deadlines` to supply a different entity or owner residency. `quote` returns `data.quote` with the saved version, service, currency, cent amounts and attempt id, or `null` until an application has a saved quote. The owner continues at the review link returned by `status`.

## Find EIN application options

For each question use `true` for yes or `false` for no. Supply only these answers. Keep identifiers private.

- `--has-ssn-or-itin` Does the responsible party have a valid SSN or ITIN?
- `--principal-business-in-us` Is the principal place of business in the US or a US territory?
- `--entity-formed-in-us` Was the entity created or organized in the US or a US territory? Check the formation record.

If formation is unknown, omit the last flag for a partial answer. Read `data.formationQuestion` when present. After confirming the answer, repeat the command with the formation flag. Read `data.eligibleChannels` for confirmed options and `data.channels` for details.

For a Wyoming LLC with its principal business in Morocco and a responsible party who has neither an SSN nor an ITIN, the options are fax and mail.

```sh
ein-llc ein-route --has-ssn-or-itin false --principal-business-in-us false --entity-formed-in-us true
```

## Bundled clients

Run `ein-llc version` to check the installed clients against their SHA-256 pins. The package includes [ein-activation-continuation 0.1.6](https://ein.llc/downloads/ein-activation-continuation-v0.1.6.tgz) for saved tasks and [ein-formation-http-client 0.1.1](https://ein.llc/downloads/ein-formation-http-client-v0.1.1.tgz) for requests, redaction and grants.

## Commands

| Command | Operation (catalog / OpenAPI) | Route | Effect |
| --- | --- | --- | --- |
| `help [--json] [command]`, `version`, `schema [command]` | n/a | none | local |
| `capabilities [--offline]` | catalog + `getFormationContract` | `GET /api/v1/service-catalog`, `GET /api/agent/v1/openapi.json` | read-only |
| `compare-states` | `compare_states` / `compareStates` | `GET /api/agent/v1/compare-states` | read-only |
| `ein-route --has-ssn-or-itin true\|false --principal-business-in-us true\|false [--entity-formed-in-us true\|false]` | `explain_ein_route` / `explainEinRoute` | `GET /api/agent/v1/ein-route` | read-only |
| `corridor --country CC --goal GOAL [--locale LANG]` | `ein.app.route.v1` | `GET /api/app/v1/route` | read-only |
| `5472-deadline --formation-state STATE --formation-date YYYY-MM-DD` | `get_compliance_deadlines` / `getComplianceDeadlines` | `GET /api/agent/v1/compliance-deadlines` | read-only |
| `compliance deadlines --entity-type … --owner-residency … --formation-state … --formation-date YYYY-MM-DD [--reportable-transactions] [--part-v-transactions] [--format json\|ics]` | `get_compliance_deadlines` / `getComplianceDeadlines`; ics: `get_compliance_calendar` / `getComplianceCalendar` | `GET /api/agent/v1/compliance-deadlines` or `/compliance.ics` | read-only |
| `assess [--dry-run] [--yes \| --confirm-effect anonymous_record_write] [--input FILE] [--task-file FILE]` (JSON on stdin) | `assess_formation_need` / `assessFormation` | `POST /api/agent/v1/assessments` | `anonymous_record_write`; preview unless confirmed |
| `prepare [--yes \| --confirm-effect provisional_application_write] [--task-file FILE] [--intended-email EMAIL]` | `prepare_application` / `prepareApplication` | `POST /api/agent/v1/applications`, body `{assessmentId, intendedEmail, operationId}` | `provisional_application_write`; preview unless confirmed |
| `task show [--task-file FILE]` | n/a | none | local read |
| `task resume [--yes \| --confirm-effect provisional_application_write]` | `prepare_application` | replays the stored bound prepare only | sends nothing unless confirmed |
| `task cancel` | n/a | none (the protocol has no agent cancel) | local write |
| `status --application-id ID` | `get_application_status` / `getApplicationStatus` | `GET /api/agent/v1/applications/{applicationId}/status` | read-only, grant |
| `quote --application-id ID` | `get_application_status` / `getApplicationStatus` | same status GET | read-only, grant |
| `doctor [--task-file FILE]` | n/a | `GET /api/healthz` | read-only |
| `claim`, `checkout` | n/a | none | always refused (`human_step_required`, `funded_step_refused`) |

Global flags: `--origin` (or `EIN_LLC_ORIGIN`, default `https://ein.llc`; http only for loopback), `--timeout-ms` (≤ 60000), `--max-response-bytes` (≤ 4194304), `--retries` (0 to 3, read-only GETs only, backoff 250 ms doubling), `--correlation-id` (optional `ae:corr:v1:` id from Agent Entry's task-continuation format; echoed, never sent, never a credential), `--json`, `--help`.

### Task, confirmation and recovery

- Task record: `--task-file` or `EIN_CONTINUATION_FILE`. Caller key: `EIN_CONTINUATION_CUSTOMER_KEY` (environment only, 12 to 128 chars, stored only as a hash). Task id: `EIN_CONTINUATION_TASK_ID`, else the stored record, else generated on the first `assess` and returned. Operation id: `task:<taskId>`, returned in output. Recipient: `--intended-email` or `EIN_CONTINUATION_INTENDED_EMAIL` (not in the assess JSON when a task file is used).
- An unconfirmed `assess` or `prepare` returns the local checks in `preview` and records `remoteQuote.served:false`. Use `quote` with the application's grant to read saved terms.
- Recovery is classified per operation (`schema <command>` → `recovery`):

  | Operation | Class | What is recorded before dispatch | What it covers |
  | --- | --- | --- | --- |
  | read-only GETs, status | `read_retry` | nothing | bounded `--retries` |
  | `assess` | `no_reconciliation_route` | with a task file: origin, task id, operation id | none: no caller key and no read-back. A lost reply stays unknown (exit 6); assessing again deliberately creates another anonymous record |
  | `prepare`, `task resume` | `caller_key_idempotent_replay` | origin, operationId and the bound body `{assessmentId, intendedEmail, operationId}` in the 0600 task file | a replay of the same key; the live OpenAPI says it returns the original application without writing again. Covers process restart while the task file and its storage remain, not host or storage loss |
  | `claim`, `checkout` | `not_dispatched` | nothing | refused locally |

  ein-llc checks the task file before it calls the continuation client for a write: bound to this origin and operation id, a stored assessment and prepare route, any stored bound body matching, and a writable directory. If not, it refuses with `recovery_record_unavailable` (exit 2): no request of any kind is sent and the task file bytes are unchanged, so it is never marked `prepare_uncertain`. The continuation client then writes the bound body before its POST, and ein-llc re-reads it before the request leaves; if that in-flight check ever refuses, the pre-call bytes are restored through the continuation's own 0600 writer (`context.taskFileRestored`).
- `prepare` never re-sends. If the record shows a lost prepare reply, it exits 6 and points to `task resume`.
- A lost prepare reply exits 6 (`unknown_outcome`, `retryable:false`, `context.operationId`). `ein-llc task resume` then sends nothing and repeats the stored operation id. `ein-llc task resume --confirm-effect provisional_application_write` sends one replay of the same bound body (same assessmentId, intendedEmail, operationId) through the continuation client. Whether the server writes again is decided by the server's operationId contract, not by this CLI.
- After a successful prepare, the output carries `boundary` (`code: "human_step_required"`, `filingAuthorization:false`), a handback with only nonsecret references (`applicationId`, `reviewUrl`, `observedAt`) and the authority the next step needs (`requiredAuthority`: the intended recipient, signed in with the verified email, claims). The claim link stays in the 0600 task file (`claimLink.printed:false`); no grant, token or caller key is handed back. Any later `prepare`, `task resume`, `claim` or `checkout` is a typed refusal with no request.
- `status` and `quote` share the application-scoped `AgentGrant` on the status GET. The owner issues it from the application. An auth error includes `recovery.grantIssuance` and `context.grantSent`.
- Supply the grant through `EIN_AGENT_GRANT` or `EIN_AGENT_GRANT_FILE` (0600). The request origin must exactly match `EIN_AGENT_GRANT_ORIGIN` (default `https://ein.llc`). Output redacts the grant value.

### API discovery

`capabilities` maps commands to the live formation catalog and OpenAPI. `schema corridor` identifies the separately versioned app route, and `schema quote` identifies the status operation it shares with `status`. An MCP caller can use `schema <command>` to discover flags and parse the single `ein-llc.cli.v1` envelope from stdout.

## Manifest and generated files

`src/manifest.mjs` is the single source for help, `help --json`, `schema`, `capabilities`, parsing and the thin task layer (task id → catalog snake_case and OpenAPI camelCase wire ids → recovery class). Request and response schemas are referenced (`openapi#/components/schemas/…`), not copied. From it, `scripts/generate.mjs` writes:

- `generated/schema.json`
- `generated/completions/ein-llc.bash`, `generated/completions/_ein-llc` (zsh)
- `generated/man/ein-llc.1`
- `SKILL.md` (agent instructions)

`node scripts/generate.mjs --check` and `test/generated.test.mjs` fail when any of them differs from the manifest. Help is progressive: `ein-llc help` lists groups, `ein-llc help <group>` lists commands, `ein-llc help <command>` shows flags, effect, recovery and hosted status.

## Output contract

Reads print one JSON line to stdout with or without `--json`. Use `help` for text. For the Wyoming example, selecting `schemaVersion`, `ok`, `command`, `operationId`, `data.input` and `data.eligibleChannels` gives this excerpt.

```json
{"schemaVersion":"ein-llc.cli.v1","ok":true,"command":"ein-route","operationId":"explain_ein_route","data":{"input":{"hasSsnOrItin":false,"principalBusinessInUs":false,"entityFormedInUs":true},"eligibleChannels":["fax","mail"]}}
```

An older service can reject the third field. The command exits with code 2 and leaves the choice to retry to you.

```json
{"schemaVersion":"ein-llc.cli.v1","ok":false,"command":"ein-route","operationId":"explain_ein_route","error":{"code":"invalid_input","category":"input","message":"HTTP 400","status":400,"retryable":false,"recovery":{"action":"fix_input","instruction":"Run `ein-llc schema <command>` and correct the named field. Nothing was changed on the server."}}}
```

stderr carries diagnostics only (`ein-llc: <code>: <message>`, retry notices). The CLI never prompts: with a terminal stdin and no `--input` it returns `missing_input`. Output is capped at 8 MiB (`output_limit`). Responses are bounded by `--max-response-bytes`.

## Exit codes

| Exit | Category | Codes |
| --- | --- | --- |
| 0 | ok | (including useful negative answers) |
| 1 | internal | `internal_error`, `client_error`, `public_client_missing`, `continuation_client_missing` |
| 2 | input | `invalid_input`, `recovery_record_unavailable`, `secret_field_rejected`, `body_limit`, `conflict`, `unknown_command`, `unknown_flag`, `missing_input`, `not_in_slice`, `effect_not_confirmed`, continuation record codes (`continuation_permissions`, `continuation_unreadable`, `continuation_absent`, `continuation_cancelled`, `unsupported_continuation`, `task_mismatch`, `task_payload_mismatch`, `customer_mismatch`, `lane_refused`, `transport_mismatch`, `recipient_required`, `recipient_changed`, `not_assessed`, `not_prepared`, `prepare_refused`, `identity_changed`, `assessment_expired`, `assessment_already_bound`) |
| 3 | auth / human authority | `missing_grant`, `grant_file_unsafe` (`context.reason`: missing, symlink, not_regular, mode, owner, too_large, unreadable; the file is not read), `grant_malformed`, `invalid_grant` (401: missing, invalid, expired or revoked; the server does not distinguish), `insufficient_scope` (403: wrong owner, recipient, scope or unverified email), `grant_origin_mismatch`, `origin_mismatch`, `human_step_required`, `funded_step_refused` |
| 4 | unavailable | `unavailable`, `rate_limited`, `timeout`, `deadline_exceeded` (network, timeout, oversize and redirect on reads surface as `unavailable`, as in `lib/http.mjs`) |
| 5 | response | `invalid_response`, `output_limit`, catalog contract codes (`capability_unavailable`, `unsupported_schema`, `contract_mismatch`, `unsupported_terms`, `unsupported_route`, `unsupported_state`, `terms_changed`, `redirect_refused`) |
| 6 | unknown_outcome | `unknown_outcome`: a write may have happened. Never retried automatically. `context.cause` is `prepare_uncertain`, `assess_uncertain` or `assess_reply_lost` |
| 7 | not_found | `not_found` (404) |
Every error carries `recovery.action` and `recovery.instruction`. `retryable` is true only for `unavailable`/`rate_limited`/`timeout` on read-only GETs; writes are never retried.

## Package

From the CLI source directory, build and verify the archive with Node.js 22.12 or newer.

```sh
npm run build:package:check
npm run build:package -- --dry-run
npm run build:package
npm run verify:cold
```

The build checks generated files, client hashes and license notices. To supply your own copy of the selected archive, use `npm run build:package -- --archive PATH`. Compare the SHA-256 of the resulting tarball with `out/pack-receipt.json`.

Install the local tarball and check the available commands.

```sh
npm install --prefix ./cli-install --offline --ignore-scripts ./out/ein-llc-0.2.3.tgz
./cli-install/node_modules/.bin/ein-llc help --json
```

For the hosted 0.2.1 release, get the archive and SHA-256 from the [EIN.LLC download manifest](https://ein.llc/downloads/ein-llc-cli.json).

## License

The CLI and both bundled clients include the MIT notice, "Copyright (c) 2026 EIN.LLC / Epistemedeus". See `LICENSE` in the package and each client directory. The Commons recovery helpers include the Apache License 2.0 in `vendor/commons-contract/LICENSE`.
