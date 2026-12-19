import { z } from "zod";
import { isoDay, sources } from "./rules.mjs";

const text = z.string().trim().min(1).max(200).refine(value => !/[\u0000-\u001f\u007f]/u.test(value));
const address = z.strictObject({
  street: text,
  locality: text.describe("City, state or province, postal code, and full country name for a foreign address."),
});
const activities = [
  "Construction", "Real estate", "Rental & leasing", "Manufacturing", "Transportation & warehousing",
  "Finance & insurance", "Health care & social assistance", "Accommodation & food service",
  "Wholesale, agent/broker", "Wholesale, other", "Retail", "Other",
];

export const ss4Input = z.strictObject({
  entity: z.enum(["foreign_owned_us_disregarded_single_member_llc", "other", "unknown"]),
  purpose: z.enum(["form_5472", "other", "unknown"]),
  employmentAndWithholding: z.enum(["none", "some", "unknown"])
    .describe("Use none only if there are no employment or withholding obligations and no employees expected in the next 12 months."),
  previouslyIssuedEin: z.boolean().optional().describe("Has the LLC on line 1 ever received an EIN? Omit if unsure. Never send the number."),
  legalName: text.optional(),
  tradeName: text.optional(),
  careOf: text.optional(),
  mailingAddress: address.optional(),
  physicalAddress: z.union([z.literal("same_as_mailing"), address]).optional(),
  principalLocation: text.describe("Actual principal business location. Use county and state for a US location.").optional(),
  responsibleParty: text.describe("Line 7c requires the full name of the individual who ultimately owns or controls the LLC. Use a placeholder for privacy.").optional(),
  tinStatus: z.enum(["has_ssn_or_itin", "no_tin_and_ineligible", "unknown"]).optional()
    .describe("Never send a taxpayer number. Use no_tin_and_ineligible only if the individual has neither an SSN nor an ITIN and is ineligible for both. Use unknown if pending, eligible without a number or unsure."),
  businessStart: isoDay.optional(),
  closingMonth: z.number().int().min(1).max(12).optional(),
  activity: z.enum(activities).optional(),
  otherActivity: text.optional().describe("Specify the activity if line 16 uses Other."),
  principalGoodsOrServices: text.optional(),
});

function line7d(status) {
  if (status === "has_ssn_or_itin") {
    return {
      value: "[Enter SSN or ITIN directly on the form]",
      action: "On 7d, enter the individual's SSN or ITIN directly on the form.",
    };
  }
  if (status === "no_tin_and_ineligible") {
    return {
      value: "foreign",
      action: 'Use "foreign" on 7d only if the individual has neither an SSN nor an ITIN and is ineligible for both.',
    };
  }
  return { action: "Resolve the individual's SSN or ITIN status before completing 7d. An entry is required." };
}

export function draftSs4(facts) {
  const input = ss4Input.parse(facts);
  const base = { formRevision: "2026-12", asOf: "2026-12-19", sources: [sources.ss4, sources.ss4Form] };
  const qualifiers = [
    ["entity", "foreign_owned_us_disregarded_single_member_llc"],
    ["purpose", "form_5472"],
    ["employmentAndWithholding", "none"],
  ];
  const unsupported = qualifiers.filter(([key, supported]) => input[key] !== supported && input[key] !== "unknown").map(([key]) => key);
  if (input.previouslyIssuedEin === true) unsupported.push("previouslyIssuedEin");
  if (unsupported.length) return { ...base, status: "unsupported", unsupported };
  const missing = qualifiers.filter(([key]) => input[key] === "unknown").map(([key]) => key);
  if (missing.length) return { ...base, status: "needs_facts", missing };

  const lines = {};
  function set(line, value, requiredInput) {
    if (value === undefined) missing.push(requiredInput);
    lines[line] = value ?? null;
  }
  set("1", input.legalName, "legalName");
  lines["2"] = input.tradeName ?? "N/A";
  lines["3"] = input.careOf ?? "N/A";
  set("4a", input.mailingAddress?.street, "mailingAddress");
  lines["4b"] = input.mailingAddress?.locality ?? null;
  const physical = input.physicalAddress === "same_as_mailing" ? input.mailingAddress : input.physicalAddress;
  if (physical && /\b(?:p\.?\s*o\.?|post office)\s*box\b/i.test(physical.street)) {
    return { ...base, status: "invalid_facts", invalid: ["physicalAddress"] };
  }
  set("5a", input.physicalAddress === "same_as_mailing" ? "N/A" : physical?.street, "physicalAddress");
  lines["5b"] = input.physicalAddress === "same_as_mailing" ? "N/A" : physical?.locality ?? null;
  set("6", input.principalLocation, "principalLocation");
  // Lines 7a and 7b apply only to a minor applicant. The applicant here is the LLC.
  lines["7a"] = null;
  lines["7b"] = null;
  set("7c", input.responsibleParty, "responsibleParty");
  const tin = line7d(input.tinStatus);
  set("7d", tin.value, "tinStatus");
  Object.assign(lines, {
    "8a": "Yes", "8b": 1, "8c": "Yes",
    "9a": { box: "Other", detail: "Foreign-owned U.S. disregarded entity-Form 5472" },
    "9b": "[Enter the state where the LLC was organized]",
    "10": { box: "Other", detail: "Foreign-owned U.S. disregarded entity filing Form 5472" },
  });
  set("11", input.businessStart, "businessStart");
  set("12", input.closingMonth, "closingMonth");
  Object.assign(lines, {
    "13": { agricultural: 0, household: 0, other: 0 },
    "14": null,
    "15": "N/A",
  });
  set("16", input.activity, "activity");
  if (input.activity === "Other") {
    if (!input.otherActivity) missing.push("otherActivity");
    lines["16"] = { box: "Other", detail: input.otherActivity ?? null };
  }
  set("17", input.principalGoodsOrServices, "principalGoodsOrServices");
  set("18", input.previouslyIssuedEin === false ? "No" : undefined, "previouslyIssuedEin");
  return {
    ...base,
    status: missing.length ? "needs_facts" : "draft_for_owner_review",
    lines,
    missing,
    ownerActions: [
      "Leave 7a unchecked and 7b blank. On 7c, use the full name of the individual who ultimately owns or controls the LLC.",
      tin.action,
      "On 9b, enter the state where the LLC was organized. Use month, day, year on 11. Write -0- in each box on 13 and skip 14.",
      "Verify all entries and add the applicant's contact details. Have a responsible, authorized member or officer who knows the LLC's affairs print their name and title, sign by hand and date the form.",
      "Leave the third-party designee blank unless you choose to authorize someone.",
    ],
  };
}
