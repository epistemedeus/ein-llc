import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CompactSign, exportJWK, generateKeyPair } from "jose";
import { verifyAuthority, authorityInput } from "../lib/authority.mjs";
import { getDeadlines, deadlinesInput } from "../lib/deadlines.mjs";
import { createFeeLookup, feeInput } from "../lib/fees.mjs";
import feeSnapshot from "../lib/fee-snapshot.json" with { type: "json" };
import { draftSs4, ss4Input } from "../lib/ss4.mjs";
import metadata from "../package.json" with { type: "json" };
import bundled from "../cli-members.json" with { type: "json" };

const ss4 = {
  entity: "foreign_owned_us_disregarded_single_member_llc",
  purpose: "form_5472",
  employmentAndWithholding: "none",
  previouslyIssuedEin: false,
  legalName: "Example Draft LLC",
  mailingAddress: { street: "100 Sample Street", locality: "Example City, Ontario, A0A 0A0, Canada" },
  physicalAddress: "same_as_mailing",
  principalLocation: "Example City, Ontario, Canada",
  responsibleParty: "Example Owner",
  tinStatus: "no_tin_and_ineligible",
  businessStart: "2026-11-01",
  closingMonth: 12,
  activity: "Other",
  otherActivity: "Software design",
  principalGoodsOrServices: "Design software interfaces",
};

const dates = {
  asOf: "2026-11-25", entity: "active_domestic_llc", formationState: "WY", formationDate: "2025-09-30",
  federal: {
    foreignOwnedUsDisregardedEntity: "yes", calendarYearUnderIrsRule: "yes", reportingYear: 2026,
    relatedPartyTransactions: "no", partVTransactions: "yes",
  },
};

async function signingKey(kid) {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const publicJwk = { ...await exportJWK(publicKey), kid, alg: "ES256", use: "sig", key_ops: ["verify"] };
  return { publicJwk, privateKey };
}

const manifest = {
  schema: "einllc.agent-authority.v1", id: "TESTABC2", check: "https://ein.llc/letter?n=TESTABC2",
  issuer: { legalName: "Example Issuer LLC", entityType: "LLC" },
  signedBy: { name: "Example Owner", title: "Member", at: "2026-11-23T00:00:00.000Z" },
  agent: { name: "Example Agent", reference: "example", role: "agent", isOwnerOrOfficer: false, maySign: false },
  may: ["quote"], limits: { currency: "USD", perTransaction: 100, perMonth: null },
  counterparties: "any", needsPerson: ["contract"],
  validFrom: "2026-11-23", validUntil: "2026-12-31", grantsAccessToMoneyOrAccounts: false,
};
async function sign(key, body = manifest) {
  return new CompactSign(new TextEncoder().encode(JSON.stringify(body)))
    .setProtectedHeader({ alg: "ES256", typ: "einllc.agent-authority.v1+jws", kid: key.publicJwk.kid })
    .sign(key.privateKey);
}
async function authorityFixture() {
  const key = await signingKey("test-key");
  return { jws: await sign(key), jwks: { keys: [key.publicJwk] }, asOf: "2026-11-25", action: "quote" };
}

// December 2026 Form SS-4 p. 1 and instructions pp. 3, 5, 6.
// Check the wire result against the form as well as against the local function.
const manualTin = "[Enter SSN or ITIN directly on the form]";
const ss4Cases = [
  [ss4, "foreign", []],
  [{ ...ss4, tinStatus: "has_ssn_or_itin" }, manualTin, []],
  [{ ...ss4, tinStatus: "unknown" }, null, ["tinStatus"]],
  [{ ...ss4, tinStatus: undefined }, null, ["tinStatus"]],
  [{ ...ss4, responsibleParty: undefined }, "foreign", ["responsibleParty"]],
  [{ ...ss4, responsibleParty: undefined, tinStatus: undefined }, null, ["responsibleParty", "tinStatus"]],
  [{ ...ss4, previouslyIssuedEin: undefined }, "foreign", ["previouslyIssuedEin"]],
];
const invalidSs4 = [
  ...["pending", "eligible_without_number", "unsure", "foreign", "", null, false].map(tinStatus => ({ tinStatus })),
  { responsibleParty: " " }, { previouslyIssuedEin: "false" }, { businessStart: "2026-13-01" },
  { ssn: "synthetic" }, { itin: "synthetic" }, { ein: "synthetic" }, { tin: "synthetic" },
  { isMinor: true }, { minorTin: "synthetic" }, { signature: "synthetic" },
  { entity: undefined }, { purpose: undefined }, { employmentAndWithholding: undefined },
];

function checkDraft(result, input, line7d, missing) {
  const { lines, ownerActions } = result;
  assert.equal(lines["7a"], null);
  assert.equal(lines["7b"], null);
  assert.equal(lines["7c"], input.responsibleParty ?? null);
  assert.equal(lines["7d"], line7d);
  assert.equal(result.status, missing.length ? "needs_facts" : "draft_for_owner_review");
  assert.deepEqual(result.missing, missing);
  assert.equal(lines["18"], missing.includes("previouslyIssuedEin") ? null : "No");
  assert.equal(result.formRevision, "2026-12");
  assert.equal(result.asOf, "2026-12-19");
  assert.deepEqual(result.sources, ["https://www.irs.gov/pub/irs-pdf/iss4.pdf", "https://www.irs.gov/pub/irs-pdf/fss4.pdf"]);
  assert.deepEqual(lines["9a"], { box: "Other", detail: "Foreign-owned U.S. disregarded entity-Form 5472" });
  assert.match(lines["9b"], /state.*organized/i);
  assert.deepEqual(lines["10"], { box: "Other", detail: "Foreign-owned U.S. disregarded entity filing Form 5472" });
  assert.deepEqual(lines["13"], { agricultural: 0, household: 0, other: 0 });
  assert.equal(lines["14"], null);
  assert.equal(lines["15"], "N/A");
  const actions = ownerActions.join(" ");
  assert.match(actions, /7c.*individual/i);
  assert.match(actions, /9b.*state/i);
  assert.match(actions, /authorized.*sign by hand.*date/i);
  assert.doesNotMatch(actions, /complete line 7[ab]/i);
  if (line7d === manualTin) assert.match(actions, /7d.*SSN or ITIN.*form/);
  if (line7d === "foreign") assert.match(actions, /7d.*ineligible for both/i);
  else assert.doesNotMatch(actions, /\bforeign\b/i);
}

test("SS-4 uses the December 2026 line numbers and requires explicit facts", () => {
  for (const [input, line7d, missing] of ss4Cases) checkDraft(draftSs4(input), input, line7d, missing);
  const result = draftSs4(ss4Input.parse(ss4));
  assert.deepEqual(result.lines["16"], { box: "Other", detail: "Software design" });
  assert.deepEqual(draftSs4({ ...ss4, tinStatus: "unknown", otherActivity: undefined }).missing, ["tinStatus", "otherActivity"]);
  const prior = draftSs4({ ...ss4, previouslyIssuedEin: true });
  assert.equal(prior.status, "unsupported");
  assert.deepEqual(prior.unsupported, ["previouslyIssuedEin"]);
  assert.equal(prior.lines, undefined);
  assert.equal(draftSs4({ ...ss4, entity: "other" }).status, "unsupported");
  assert.equal(draftSs4({ ...ss4, purpose: "other" }).status, "unsupported");
  for (const key of ["entity", "purpose", "employmentAndWithholding"]) {
    const unknown = draftSs4({ ...ss4, [key]: "unknown" });
    assert.equal(unknown.status, "needs_facts");
    assert.deepEqual(unknown.missing, [key]);
    assert.equal(unknown.lines, undefined);
  }
  assert.equal(draftSs4({ ...ss4, employmentAndWithholding: "some" }).status, "unsupported");
  assert.equal(draftSs4({ ...ss4, physicalAddress: { street: "P.O. BOX 10", locality: "Example" } }).status, "invalid_facts");
  assert.equal(ss4Input.safeParse({ ...ss4, businessStart: "2026-02-29" }).success, false);
  for (const fields of invalidSs4) {
    assert.equal(ss4Input.safeParse({ ...ss4, ...fields }).success, false);
    assert.throws(() => draftSs4({ ...ss4, ...fields }));
  }
});

test("dates use stated transaction facts, calendar rules and first/next actual state obligations", () => {
  const result = getDeadlines(deadlinesInput.parse(dates));
  assert.equal(result.federal.status, "required_for_stated_year");
  assert.equal(result.federal.due, "2027-04-15");
  assert.deepEqual(result.state.first, { scheduled: "2026-09-01", ordinaryTimelyThrough: "2026-09-01" });
  assert.deepEqual(getDeadlines({ ...dates, formationDate: "2024-09-30" }).state.first,
    { scheduled: "2025-09-01", ordinaryTimelyThrough: "2025-09-02" });
  assert.deepEqual(getDeadlines({ ...dates, formationDate: "2022-01-03" }).state.first,
    { scheduled: "2023-01-01", ordinaryTimelyThrough: "2023-01-03" });
  assert.deepEqual(getDeadlines({ ...dates, formationDate: "2024-10-31", formationState: "DE" }).state.first,
    { scheduled: "2025-06-01", ordinaryTimelyThrough: "2025-06-01" });
  assert.equal(getDeadlines({ ...dates, formationState: "TX" }).state.status, "unsupported_state");
  assert.equal(getDeadlines({ ...dates, entity: "other" }).status, "outside_entity_scope");
  assert.equal(getDeadlines({ ...dates, formationDate: "2030-01-01" }).status, "formation_after_as_of");
  assert.equal(deadlinesInput.safeParse({ ...dates, formationDate: "2026-04-31" }).success, false);
  assert.equal(deadlinesInput.safeParse({ ...dates, formationState: "ZZ" }).success, false);
  const federal = (year, overrides = {}) => getDeadlines({
    ...dates, asOf: `${year}-12-31`, formationDate: "2010-01-01", federal: { ...dates.federal, reportingYear: year, ...overrides },
  }).federal;
  assert.equal(federal(2021).due, "2022-04-18"); // Friday observed DC holiday.
  assert.equal(federal(2022).due, "2023-04-18"); // Saturday plus Monday observed DC holiday.
  assert.equal(federal(2027).due, "2028-04-18"); // Saturday plus Monday observed DC holiday.
  assert.equal(federal(2025, { partVTransactions: "unknown" }).status, "needs_transaction_facts");
  assert.equal(federal(2025, { partVTransactions: "no" }).status, "no_reportable_transactions_for_stated_year");
  assert.equal(federal(2025, { calendarYearUnderIrsRule: "no" }).status, "calendar_year_required");
});

const fees = createFeeLookup(feeSnapshot);
const fee = (state, fields = {}) => fees(feeInput.parse({ state, formationDate: "2027-06-01", ...fields }));

test("dated fee schedule covers 51 formation routes and uses Tennessee's member count", () => {
  assert.equal(feeSnapshot.asOf, "2026-11-25");
  assert.equal(feeSnapshot.formation.length, 51);
  assert.equal(new Set(feeSnapshot.formation.map(row => row.state)).size, 51);
  for (const [state, cents, method] of [
    ["DE", 11000, "document_upload"], ["KS", 8500, "online"], ["GA", 10500, "online"],
    ["AL", 22500, "mail"], ["IN", 10000, "mail"], ["NE", 11000, "mail"], ["HI", 5100, "online"], ["VT", 15500, "online"],
  ]) {
    assert.equal(fee(state).formation.cents, cents);
    assert.equal(fee(state).formation.method, method);
  }
  assert.deepEqual(fee("AL").formation.components.map(row => row.cents), [20000, 2500]);
  assert.deepEqual([1, 6, 7, 20].map(memberCount => fee("TN", { memberCount }).formation.cents), [30000, 30000, 35000, 100000]);
  assert.equal(fee("TN", { memberCount: 7 }).formation.formula.maximumCents, 300000);
  assert.equal(fee("TN").formation.cents, null);
  assert.equal(fee("TN").formation.reason, "member_count_required");
  assert.equal(fee("TN", { memberCount: 21 }).formation.cents, null);
  assert.equal(fee("TN", { memberCount: 21 }).formation.reason, "unsupported_member_count");
  assert.equal(feeInput.safeParse({ state: "TN", formationDate: "2027-06-01", memberCount: 0 }).success, false);
  assert.throws(() => createFeeLookup({ ...feeSnapshot, formation: Array(51).fill(feeSnapshot.formation[0]) }));
});

test("Delaware includes its June 1 tax only through the inclusive anniversary", () => {
  const before = fee("DE", { formationDate: "2027-05-31" });
  assert.equal(before.firstYearStateTotalCents, 11000);
  assert.deepEqual(before.firstYear.window, { from: "2027-05-31", through: "2028-05-31", inclusive: true });
  assert.equal(before.firstYear.scheduledCharges[0].inWindowCents, 0);
  assert.equal(before.firstYear.scheduledCharges[0].stateChargeCents, 40000);
  assert.equal(before.firstYear.scheduledCharges[0].status, "due_after_window");
  const at = fee("DE");
  assert.equal(at.firstYear.window.through, "2028-06-01");
  assert.equal(at.firstYear.scheduledCharges[0].dueDate, "2028-06-01");
  assert.equal(at.firstYear.scheduledCharges[0].inWindowCents, 40000);
  assert.equal(at.firstYearStateTotalCents, 51000);
  assert.ok(at.excludes.includes("EIN.LLC service fees"));
});

test("Wyoming uses exact qualifying assets and withholds unqualified totals", () => {
  assert.equal(fee("WY", { wyomingAssetsCents: 0 }).firstYearStateTotalCents, 16000);
  assert.equal(fee("WY", { wyomingAssetsCents: 29_999_999 }).firstYearStateTotalCents, 16000);
  assert.equal(fee("WY", { wyomingAssetsCents: 30_000_000 }).firstYearStateTotalCents, 16000);
  const assets = fee("WY", { formationDate: "2027-09-15", wyomingAssetsCents: 100_000_000 });
  assert.equal(assets.firstYear.scheduledCharges[0].dueDate, "2028-09-01");
  assert.equal(assets.firstYear.scheduledCharges[0].inWindowCents, 20000);
  assert.equal(assets.firstYearStateTotalCents, 30000);
  assert.equal(fee("WY", { wyomingAssetsCents: 30_005_000 }).firstYearStateTotalCents, 16001);
  const fraction = fee("WY", { wyomingAssetsCents: 30_000_001 });
  assert.equal(fraction.firstYearStateTotalCents, null);
  assert.deepEqual(fraction.firstYear.missing, ["official_rounding_required"]);
  assert.equal(fee("WY").firstYearStateTotalCents, null);
  assert.deepEqual(fee("WY").firstYear.missing, ["qualifying_wyoming_assets_required"]);
  for (const state of ["NM", "FL", "TN", "CA", "NV"]) {
    assert.equal(fee(state).firstYearStateTotalCents, null);
    assert.equal(fee(state).firstYear.coverage, "unknown");
    assert.ok(fee(state).firstYear.missing.length > 0);
  }
  const leap = fee("DE", { formationDate: "2028-02-29" });
  assert.equal(leap.formation.cents, 11000);
  assert.equal(leap.firstYearStateTotalCents, null);
  assert.equal(fee("DE", { formationDate: "2026-11-24" }).status, "historical_date_not_covered");
  assert.equal(feeInput.safeParse({ state: "DE", formationDate: "2027-02-29" }).success, false);
  assert.equal(feeInput.safeParse({ state: "DE" }).success, false);
  assert.equal(feeInput.safeParse({ state: "ZZ", formationDate: "2027-06-01" }).success, false);
});

test("letter uses signature, schema, signed dates and scope, with live authority unknown", async () => {
  const oldKey = await signingKey("old");
  const newKey = await signingKey("new");
  const wrongKey = await signingKey("new");
  const good = { jws: await sign(newKey), jwks: { keys: [oldKey.publicJwk, newKey.publicJwk] }, asOf: "2026-11-25", action: "quote" };
  const result = await verifyAuthority(authorityInput.parse(good));
  assert.equal(result.signature, "valid");
  assert.equal(result.schema, "valid");
  assert.equal(result.actionListed, true);
  assert.equal(result.signedWindow, "within_window");
  assert.equal(result.usable, false);
  assert.equal(result.currentStatus, "unknown");
  assert.equal("manifest" in result, false);
  assert.equal((await verifyAuthority({ ...good, action: "refund" })).actionListed, false);
  assert.equal((await verifyAuthority({ ...good, asOf: "2027-01-01" })).signedWindow, "expired");
  assert.equal((await verifyAuthority({ ...good, asOf: "2026-11-22" })).signedWindow, "pending");
  assert.equal((await verifyAuthority({ ...good, jwks: { keys: [oldKey.publicJwk] } })).reason, "unknown_kid");
  assert.equal((await verifyAuthority({ ...good, jwks: { keys: [wrongKey.publicJwk] } })).reason, "signature_invalid");
  assert.equal((await verifyAuthority({ ...good, jws: await sign(oldKey) })).signature, "valid");
  assert.equal((await verifyAuthority({ ...good, jws: "invalid" })).reason, "invalid_profile");
  const [header, body, signature] = good.jws.split(".");
  assert.equal((await verifyAuthority({ ...good, jws: [header, body, (signature[0] === "A" ? "B" : "A") + signature.slice(1)].join(".") })).reason, "signature_invalid");
  assert.equal((await verifyAuthority({ ...good, jws: await sign(newKey, { ...manifest, may: ["sign"] }) })).reason, "invalid_manifest");
  assert.equal(authorityInput.safeParse({ ...good, jwks: { keys: [{ ...newKey.publicJwk, d: "synthetic" }] } }).success, false);
  // A later revoked/replaced status is independent of a valid, previously issued token.
  for (const status of ["revoked", "replaced"]) {
    assert.equal(authorityInput.safeParse({ ...good, currentStatus: status }).success, false);
    assert.equal((await verifyAuthority(good)).currentStatus, "unknown");
  }
});

test("preserved CLI manifest verifies every bundled member", () => {
  const names = readdirSync("cli", { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name).slice(4)).sort();
  assert.equal(names.length, 45);
  assert.deepEqual(names, Object.keys(bundled.members).filter(name => !Object.hasOwn(bundled.excludedDocumentation, name)).sort());
  for (const name of names) assert.equal(createHash("sha256").update(readFileSync(join("cli", name))).digest("hex"), bundled.members[name], name);
});

test("installed stdio receives initialize, all local tools, failure recovery and child close", async () => {
  const command = process.env.EIN_TEST_COMMAND ?? process.execPath;
  const args = process.env.EIN_TEST_ARGS ? JSON.parse(process.env.EIN_TEST_ARGS) : ["bin/ein-llc.mjs"];
  const env = process.env.EIN_TEST_ENV ? JSON.parse(process.env.EIN_TEST_ENV) : {};
  const transport = new StdioClientTransport({ command, args, env, cwd: process.env.EIN_TEST_CWD, stderr: "pipe" });
  let stderr = "";
  transport.stderr?.on("data", chunk => { stderr += chunk; });
  const client = new Client({ name: "ein-offline-proof", version: "1.0.0" });
  try {
    await client.connect(transport, { timeout: 60_000 });
    assert.deepEqual(client.getServerVersion(), { name: "ein-llc-local", version: metadata.version });
    const list = await client.listTools();
    assert.deepEqual(list.tools.map(t => t.name).sort(), ["draft_ss4", "get_compliance_deadlines", "get_state_fees", "verify_authority_letter"]);
    assert.ok(list.tools.every(t => t.annotations.readOnlyHint && !t.annotations.openWorldHint));
    const call = (name, args) => client.callTool({ name, arguments: args });
    const de = { state: "DE", formationDate: "2027-06-01" };
    assert.equal((await call("get_state_fees", de)).structuredContent.firstYearStateTotalCents, 51000);
    assert.equal((await call("get_state_fees", { ...de, formationDate: "2027-02-29" })).isError, true);
    assert.equal((await call("get_state_fees", { ...de, formationDate: "2027-05-31" })).structuredContent.firstYearStateTotalCents, 11000);
    assert.equal((await call("get_state_fees", { ...de, state: "WY", wyomingAssetsCents: 100_000_000 })).structuredContent.firstYearStateTotalCents, 30000);
    assert.equal((await call("get_state_fees", { ...de, state: "TN", memberCount: 7 })).structuredContent.formation.cents, 35000);
    assert.equal((await call("get_state_fees", { ...de, state: "FL" })).structuredContent.firstYearStateTotalCents, null);
    async function draft(input) {
      const reply = await call("draft_ss4", input);
      assert.ok(!reply.isError);
      assert.deepEqual(JSON.parse(reply.content[0].text), reply.structuredContent);
      assert.deepEqual(reply.structuredContent, draftSs4(input));
      return reply.structuredContent;
    }
    for (const [input, line7d, missing] of ss4Cases) checkDraft(await draft(input), input, line7d, missing);
    const schema = list.tools.find(tool => tool.name === "draft_ss4").inputSchema;
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual(schema.properties.tinStatus.enum, ["has_ssn_or_itin", "no_tin_and_ineligible", "unknown"]);
    assert.equal(schema.properties.tinStatus.default, undefined);
    assert.match(schema.properties.tinStatus.description, /ineligible.*pending/i);
    assert.match(schema.properties.responsibleParty.description, /individual/i);
    assert.equal((await draft({ ...ss4, previouslyIssuedEin: true })).status, "unsupported");
    assert.equal((await draft({ ...ss4, purpose: "unknown" })).status, "needs_facts");
    for (const fields of invalidSs4) {
      const error = await call("draft_ss4", { ...ss4, ...fields });
      assert.equal(error.isError, true);
      assert.equal(error.structuredContent, undefined);
    }
    const next = { ...ss4, legalName: "Another Sample LLC", tinStatus: "has_ssn_or_itin" };
    const recovered = await draft(next);
    assert.equal(recovered.lines["1"], next.legalName);
    checkDraft(recovered, next, manualTin, []);
    assert.equal((await call("get_compliance_deadlines", dates)).structuredContent.federal.due, "2027-04-15");
    const fixture = await authorityFixture();
    const proof = (await call("verify_authority_letter", fixture)).structuredContent;
    assert.equal(proof.signature, "valid");
    assert.equal(proof.schema, "valid");
    assert.equal(proof.currentStatus, "unknown");
    assert.equal((await call("verify_authority_letter", { ...fixture, jws: "invalid" })).structuredContent.signature, "invalid");
    assert.equal(stderr.includes(ss4.responsibleParty), false);
    assert.equal(stderr.includes(fixture.jws), false);
    assert.equal(stderr.includes("PermissionDenied"), false);
  } finally {
    await client.close();
  }
  assert.equal(transport.pid, null);
});
