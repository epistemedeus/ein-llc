/** SPDX-License-Identifier: MIT
 * Command handlers. Read-only GETs go through the public client's transport
 * (tools/public-ein-http-client). Writes and task commands live in flows.mjs.
 */
import { CliError, readFetch, withReadRetries } from "./errors.mjs";
import {
  CLI_VERSION,
  COMMANDS,
  EFFECTS,
  EIN_ROUTE_EXAMPLE,
  ENVELOPE_SCHEMA_VERSION,
  MANIFEST_VERSION,
  describeCommand,
  findCommand,
  helpIndex,
  matchCommand,
} from "./manifest.mjs";
import { assess, checkout, claim, doctor, prepare, quote, status, taskCancel, taskResume, taskShow } from "./flows.mjs";
import { runtimeInfo } from "./locate.mjs";
import { commandHelpText, groupHelpText, groupNames, helpIndexText } from "./render.mjs";
import { getBoundedText } from "./text.mjs";

function str(value) {
  return typeof value === "string" ? value : null;
}

function transport(ctx) {
  return ctx.pub.http.createTransport({
    origin: ctx.origin,
    fetch: readFetch(ctx.fetch),
    timeoutMs: ctx.timeoutMs,
    maxResponseBytes: ctx.maxResponseBytes,
  });
}

function queryString(entry, flags) {
  const params = new URLSearchParams(entry.queryDefaults);
  for (const flag of entry.flags) {
    if (!flag.param || flags[flag.name] === undefined) continue;
    params.set(flag.param, String(flags[flag.name]));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

async function getJson(ctx, entry, flags) {
  const path = `${entry.http.path}${queryString(entry, flags)}`;
  const t = transport(ctx);
  const { payload } = await withReadRetries(ctx, () => t.request("GET", path, { success: [200] }));
  if (!isRecord(payload)) {
    throw new CliError({ code: "invalid_response", message: "expected a JSON object" });
  }
  return payload;
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function summarizeCatalog(catalog) {
  const operations = Array.isArray(catalog.operations) ? catalog.operations : [];
  return {
    schema: str(catalog.schema),
    catalogVersion: str(catalog.catalogVersion),
    operations: operations.slice(0, 200).map((op) => ({
      id: str(op?.id),
      method: str(op?.method),
      path: str(op?.path),
      mode: str(op?.mode),
    })),
  };
}

function summarizeOpenApi(openapi) {
  const operations = [];
  for (const [path, item] of Object.entries(openapi.paths || {})) {
    for (const [method, op] of Object.entries(item || {})) {
      if (!op || typeof op !== "object" || !str(op.operationId)) continue;
      const schemes = (Array.isArray(op.security) ? op.security : []).flatMap((req) => Object.keys(req || {}));
      operations.push({
        operationId: op.operationId,
        method: method.toUpperCase(),
        path,
        auth: schemes.includes("FirebaseIdToken") ? "human_only" : schemes.includes("AgentGrant") ? "agent_grant" : "none",
      });
    }
  }
  return {
    openapi: str(openapi.openapi),
    title: str(openapi.info?.title),
    version: str(openapi.info?.version),
    operations: operations.slice(0, 200),
  };
}

/** What the CLI can change, what it needs to do so, and what it never does. */
function effectsSummary() {
  return {
    confirmable: EFFECTS.map((effect) => ({
      effect,
      commands: COMMANDS.filter((entry) => entry.effect === effect).map((entry) => entry.command),
      confirmWith: ["--yes", `--confirm-effect ${effect}`],
    })),
    unconfirmedWrites: "preview",
    grant: { sources: ["EIN_AGENT_GRANT", "EIN_AGENT_GRANT_FILE"], origin: "EIN_AGENT_GRANT_ORIGIN (exact match)", commands: COMMANDS.filter((entry) => entry.auth === "agent_grant").map((entry) => entry.command) },
    humanOnly: COMMANDS.filter((entry) => entry.effect === "human_only").map((entry) => entry.command),
    never: ["claim", "checkout", "payment", "filing", "signing", "server_cancel"],
    filingAuthorization: false,
    paymentAuthority: false,
  };
}

function manifestCommands(catalogIds, openapiIds) {
  const out = [];
  for (const entry of COMMANDS) {
    const rows = [{ variant: null, operationId: entry.operationId, openapiOperationId: entry.openapiOperationId }];
    for (const [variant, v] of Object.entries(entry.variants || {})) {
      rows.push({ variant, operationId: v.operationId, openapiOperationId: v.openapiOperationId });
    }
    for (const row of rows) {
      let availability = entry.http ? (catalogIds ? "not_advertised" : "unchecked_offline") : "local";
      if (row.operationId) {
        if (!catalogIds) availability = "unchecked_offline";
        else availability = catalogIds.has(row.operationId) && openapiIds.has(row.openapiOperationId) ? "advertised" : "not_advertised";
      }
      out.push({
        command: entry.command,
        ...(row.variant ? { variant: row.variant } : {}),
        operationId: row.operationId ?? null,
        openapiOperationId: row.openapiOperationId ?? null,
        effect: entry.effect,
        auth: entry.auth,
        ...(entry.dispatch ? { dispatch: entry.dispatch } : {}),
        ...(EFFECTS.includes(entry.effect) ? { confirmEffect: entry.effect } : {}),
        availability,
      });
    }
  }
  return out;
}

async function capabilities(ctx, { flags }) {
  if (flags.offline) {
    return { data: { offline: true, manifestVersion: MANIFEST_VERSION, effects: effectsSummary(), commands: manifestCommands(null, null) } };
  }
  const client = new ctx.pub.client.FormationHttpClient({
    origin: ctx.origin,
    fetch: ctx.fetch,
    timeoutMs: ctx.timeoutMs,
    maxResponseBytes: ctx.maxResponseBytes,
  });
  const found = await withReadRetries(ctx, () => client.discover());
  const catalog = summarizeCatalog(found.catalog);
  const openapi = summarizeOpenApi(found.openapi);
  const catalogIds = new Set(catalog.operations.map((op) => op.id).filter(Boolean));
  const openapiIds = new Set(openapi.operations.map((op) => op.operationId));
  return {
    origin: found.origin,
    data: {
      offline: false,
      manifestVersion: MANIFEST_VERSION,
      catalog,
      openapi,
      effects: effectsSummary(),
      commands: manifestCommands(catalogIds, openapiIds),
      humanOnly: openapi.operations.filter((op) => op.auth === "human_only").map((op) => op.operationId),
    },
    next: [
      { command: "ein-llc schema ein-route", why: "Inspect a read-only operation before calling it." },
      EIN_ROUTE_EXAMPLE,
    ],
  };
}

function schemaCommand(ctx, { args }) {
  if (!args.length) {
    return { data: { manifestVersion: MANIFEST_VERSION, envelope: ENVELOPE_SCHEMA_VERSION, commands: COMMANDS.map(describeCommand) } };
  }
  const entry = matchCommand(args);
  if (!entry || entry.command.split(" ").length !== args.length) {
    throw new CliError({ code: "unknown_command", message: `unknown command: ${args.join(" ").slice(0, 80)}` });
  }
  return { operationId: entry.operationId ?? null, data: describeCommand(entry) };
}

/** Progressive help: groups, then one group, then one command. --json for machines. */
function helpCommand(ctx, { args, global }) {
  if (args.length === 1 && !matchCommand(args) && groupNames().includes(args[0])) {
    const commands = COMMANDS.filter((entry) => entry.group === args[0]).map((entry) => ({ command: entry.command, summary: entry.summary, effect: entry.effect }));
    return global.json ? { data: { group: args[0], commands } } : { text: groupHelpText(args[0]) };
  }
  if (args.length) {
    const entry = matchCommand(args);
    if (!entry || entry.command.split(" ").length !== args.length) {
      throw new CliError({ code: "unknown_command", message: `unknown command: ${args.join(" ").slice(0, 80)}` });
    }
    return global.json ? { data: describeCommand(entry) } : { text: commandHelpText(entry) };
  }
  if (global.json) return { data: helpIndex() };
  return { text: helpIndexText() };
}

function versionCommand() {
  return {
    data: {
      cli: CLI_VERSION,
      manifestVersion: MANIFEST_VERSION,
      envelope: ENVELOPE_SCHEMA_VERSION,
      runtime: runtimeInfo(),
    },
  };
}

async function compareStates(ctx, { entry, flags }) {
  return { origin: ctx.origin, data: await getJson(ctx, entry, flags) };
}

async function einRoute(ctx, { entry, flags }) {
  const data = await getJson(ctx, entry, flags);
  const next = [{ command: "ein-llc compliance deadlines --help", why: "Dated obligations after formation." }];
  if (flags["entity-formed-in-us"] === undefined && str(data.formationQuestion)?.trim()) {
    next.unshift({
      command: "ein-llc help ein-route",
      why: "Partial answer. Ask the question in data.formationQuestion. Run again with --entity-formed-in-us true for yes or false for no.",
    });
  }
  return { origin: ctx.origin, data, next };
}

async function corridor(ctx, { entry, flags }) {
  const country = flags.country.toUpperCase();
  const data = await getJson(ctx, entry, { ...flags, country });
  if (data.schema !== "ein.app.route.v1" || data.country !== country || data.goal !== flags.goal ||
      data.locale !== flags.locale || !Array.isArray(data.sources) || !Array.isArray(data.steps) ||
      !Array.isArray(data.waysToGetPaid) || (data.formationPrice !== null && !isRecord(data.formationPrice))) {
    throw new CliError({ code: "invalid_response", message: "response does not match the app route contract" });
  }
  return { origin: ctx.origin, data };
}

const COMPLIANCE_STATES = new Set(["wy", "wyoming", "de", "delaware", "nm", "new mexico", "fl", "florida", "tx", "texas", "ca", "california"]);

async function form5472Deadline(ctx, { entry, flags }) {
  const state = flags["formation-state"].trim();
  if (!COMPLIANCE_STATES.has(state.toLowerCase())) {
    throw new CliError({ code: "invalid_input", field: "formation-state", message: "use a supported formation state name or code" });
  }
  const data = await getJson(ctx, entry, { ...flags, "formation-state": state });
  if (!isRecord(data.form5472) || !Array.isArray(data.obligations) || data.effects?.readOnly !== true) {
    throw new CliError({ code: "invalid_response", message: "response does not match the Form 5472 deadline contract" });
  }
  return { origin: ctx.origin, data };
}

async function complianceDeadlines(ctx, { entry, flags }) {
  if (flags.format !== "ics") return { origin: ctx.origin, data: await getJson(ctx, entry, flags) };
  const variant = entry.variants.ics;
  const path = `${variant.http.path}${queryString(entry, flags)}`;
  const result = await withReadRetries(ctx, () =>
    getBoundedText(ctx.pub.http, {
      origin: ctx.origin,
      path,
      fetch: ctx.fetch,
      timeoutMs: ctx.timeoutMs,
      maxResponseBytes: ctx.maxResponseBytes,
      expectContentType: variant.contentType,
    }),
  );
  return {
    operationId: variant.operationId,
    origin: ctx.origin,
    data: { contentType: result.contentType, bytes: Buffer.byteLength(result.text, "utf8"), ics: result.text },
  };
}

const HANDLERS = {
  help: helpCommand,
  version: versionCommand,
  schema: schemaCommand,
  capabilities,
  "compare-states": compareStates,
  "ein-route": einRoute,
  corridor,
  "5472-deadline": form5472Deadline,
  "compliance deadlines": complianceDeadlines,
  assess,
  prepare,
  "task show": taskShow,
  "task resume": taskResume,
  "task cancel": taskCancel,
  status,
  quote,
  doctor,
  claim,
  checkout,
};

export function handlerFor(entry) {
  const handler = HANDLERS[entry.command];
  if (!handler || !findCommand(entry.command)) throw new CliError({ code: "unknown_command", message: "no handler" });
  return handler;
}
