# EIN.LLC local tools and CLI

[![EIN LLC MCP server](https://glama.ai/mcp/servers/epistemedeus/ein-llc/badges/score.svg)](https://glama.ai/mcp/servers/epistemedeus/ein-llc)

State filing fees for a new LLC are $100 in Wyoming and $110 in Delaware. [Compare six states and see the government sources (JSON)](https://ein.llc/api/agent/v1/compare-states).

Already have a US company? [Check line 7 of Form SS-4](https://ein.llc/tools/ss4-check?utm_source=ein-tools&utm_medium=readme&utm_campaign=ss4-line7&utm_content=quickstart) before applying for an EIN.

Prepare paperwork, plan state filing costs, check filing dates and verify signed letters on your machine. Once dependencies are installed, the local MCP server runs over stdio with no network connection, account or API key.

| MCP tool | What you get |
| --- | --- |
| `get_state_fees` | Dated formation charges for all 50 states and DC. First-year totals cover the stated Delaware or Wyoming case. |
| `draft_ss4` | Line entries for a foreign-owned US disregarded single-member LLC that needs an EIN for Form 5472 and has no employment or withholding obligations. |
| `get_compliance_deadlines` | The ordinary calendar-year Form 5472 deadline with pro forma Form 1120, plus the first and next Wyoming annual report or Delaware LLC tax date. |
| `verify_authority_letter` | Offline ES256 verification against public keys you trust. Reports signed dates and scope. Current status, including revocation or replacement, requires the issuer. |

## Connect over stdio

Use Node.js 22.12 or later and npm.

```sh
npx --yes github:epistemedeus/ein-llc
```

```json
{
  "mcpServers": {
    "ein-llc": {
      "command": "npx",
      "args": ["--yes", "github:epistemedeus/ein-llc"]
    }
  }
}
```

Append `#` and the full commit SHA to pin a specific source revision. From a clean source checkout, run `npm ci --ignore-scripts` followed by `node bin/ein-llc.mjs`. The local server reports **0.4.0** at MCP initialization.

For the [typed local entry point](mod.ts), tested with Deno 2.9.6:

```sh
deno check --config jsr.json mod.ts
deno run --cached-only --deny-net --config jsr.json mod.ts
```

## Find an IRS application route with the CLI

With arguments such as `--version` or `--help`, the GitHub package runs **CLI 0.2.3**. The `ein-route` command sends your answers to the hosted EIN.LLC service. Without arguments, the local stdio server stays offline.

Agents should ask the caller for permission before sending these answers. Use only `true` or `false`. Keep personal identifiers private.

For a Wyoming LLC with its principal place of business abroad and a responsible party with neither an SSN nor an ITIN, the options are **fax or mail**.

```sh
npx --yes github:epistemedeus/ein-llc ein-route --has-ssn-or-itin false --principal-business-in-us false --entity-formed-in-us true
```

Read `data.eligibleChannels` for the options. Both location flags count US territories as part of the US. If you don’t know where the company formed, omit `--entity-formed-in-us` for an incomplete answer. Use the formation record to answer `data.formationQuestion` before running again.

## Connect to hosted MCP

Use the hosted EIN.LLC endpoint for formation assessments, applications and EIN workflows. The local stdio server above remains available for offline tools.

### Claude Code

The local marketplace install was tested on Claude Code 2.1.336. Install with `--marketplace` (available since 2.1.292).

```sh
claude plugin install ein-llc --marketplace epistemedeus/ein-llc --scope user
```

Claude Code accepts this plugin from its marketplace. Validation reports a warning for the existing CLI files in `bin/`.

To add the hosted server directly:

```sh
claude mcp add --transport http --scope user ein-llc https://ein.llc/mcp
```

### Cursor

Merge these entries into `mcpServers` in `.cursor/mcp.json` or `~/.cursor/mcp.json`. Keep your other entries.

```json
{
  "mcpServers": {
    "ein-llc": {
      "url": "https://ein.llc/mcp"
    }
  }
}
```

- [Connect ein-llc in Cursor](cursor://anysphere.cursor-deeplink/mcp/install?name=ein-llc&config=eyJ1cmwiOiJodHRwczovL2Vpbi5sbGMvbWNwIn0%3D)

Each link opens Cursor’s installation prompt. Review and approve the entry in the client.

### Smithery direct URLs

Smithery 1.2.0 can write these native connections from their public URLs. Claude Code entries are local to the project where you run the command.
For a Cursor config with existing URL-only entries, merge the JSON above or use the install links. The Smithery writer can replace those existing entries with empty objects.
Use the Cursor commands below with a fresh config or the tested explicit HTTP entries.

```sh
npx --yes smithery@1.2.0 --json mcp add https://ein.llc/mcp --client claude-code --name ein-llc
npx --yes smithery@1.2.0 --json mcp add https://ein.llc/mcp --client cursor --name ein-llc
```

These commands save configuration. Use the client to connect and review each tool’s inputs and approval requirements. Smithery Registry publication is a separate service and was unverified.

## Example tool arguments

**Delaware state fee planning.** Formation on May 31 has a $110 total through the first anniversary. Move the proposed date to June 1 and the $400 annual tax falls on the anniversary, for $510 total under the dated schedule.

```json
{"state":"DE","formationDate":"2027-05-31"}
```

For Wyoming, supply `wyomingAssetsCents` as the value of assets located and employed in Wyoming, including explicit zero when appropriate. The first report costs the greater of $60 and $0.0002 per qualifying dollar. A case requiring unverified rounding returns an unknown total. Tennessee requires `memberCount` from 1 to 20. Its paper formation fee is $50 per member, with a $300 minimum and a $3,000 statutory cap.

The [November 25, 2026 snapshot](lib/fee-snapshot.json) records each fee's official source and filing route. Complete totals cover an ordinary domestic LLC that stays active through the first anniversary. They exclude commercial registered agents, expedited service, EIN.LLC fees, penalties and separate costs triggered by business activity, nexus or local requirements. Other states return a formation charge and an unknown first-year total. A February 29 formation returns the formation charge and leaves the anniversary total open. Historical dates require the historical schedule.

**Form SS-4 draft.** Call `draft_ss4` locally with placeholders for personal details. Keep taxpayer numbers, signatures and documents out of the client. This example uses the [December 2026 form](https://www.irs.gov/pub/irs-pdf/fss4.pdf).

```json
{
  "entity":"foreign_owned_us_disregarded_single_member_llc",
  "purpose":"form_5472",
  "employmentAndWithholding":"none",
  "previouslyIssuedEin":false,
  "legalName":"Example Studio LLC",
  "mailingAddress":{"street":"Sample Street","locality":"Example City, WY 00000"},
  "physicalAddress":"same_as_mailing",
  "principalLocation":"Example County, WY",
  "responsibleParty":"Example Owner",
  "tinStatus":"unknown",
  "businessStart":"2026-11-01",
  "closingMonth":12,
  "activity":"Other",
  "otherActivity":"Software design",
  "principalGoodsOrServices":"Design software interfaces"
}
```

This returns `needs_facts` with `missing: ["tinStatus"]`, `7c` set to `Example Owner` and `7d` set to `null`. Use `unknown` or omit `tinStatus` if a number is pending, the individual is eligible without one or you are unsure.

- With `has_ssn_or_itin`, enter the individual's SSN or ITIN yourself on 7d.
- Use `no_tin_and_ineligible` only if the individual has neither number and is ineligible for both. Only then does 7d say `foreign`. See the [instructions, page 3](https://www.irs.gov/pub/irs-pdf/iss4.pdf#page=3).

Line 18 asks whether this LLC has ever received an EIN. Omit `previouslyIssuedEin` if unsure. A prior EIN is outside this draft's scope. Even with `draft_for_owner_review`, replace placeholders on the form, check all entries and follow `ownerActions` for review and signature. The tool does not determine eligibility or file anything.

**Upgrading from 0.3.0.** Update your source pin, restart the client and check for server 0.4.0 and `formRevision: "2026-12"`. Regenerate saved drafts. Read `lines["7c"]` for the responsible individual's full name and `lines["7d"]` for the number instructions or entry. Lines 7a and 7b are for a minor applicant and both return `null` here. Line 9b now prompts you to enter the LLC's state of organization on the form.

**Filing dates.** Supply known related-party and Part V transaction facts for the calendar year being assessed.

```json
{
  "asOf":"2026-11-25",
  "entity":"active_domestic_llc",
  "formationState":"WY",
  "formationDate":"2025-09-30",
  "federal":{
    "foreignOwnedUsDisregardedEntity":"yes",
    "calendarYearUnderIrsRule":"yes",
    "reportingYear":2026,
    "relatedPartyTransactions":"no",
    "partVTransactions":"yes"
  }
}
```

**Authority letter.** Supply the compact signed copy as `jws`, the trusted issuer's public key set as `jwks`, and the date as `asOf`. Optionally set `action` to a signed action such as `quote`. An action listed in the letter conveys no access to accounts or funds.

The server does not store or log tool inputs. Your MCP client receives the output and may retain it. Keep taxpayer numbers and private keys out of your client. Review and sign any draft yourself, and check current official instructions and any special relief before filing. See [sources and limitations](PROVENANCE.md).

Run `npm test` for the local, stdio and CLI integrity checks. Run `deno publish --dry-run --config jsr.json` from a clean checkout to check the JSR source package.
