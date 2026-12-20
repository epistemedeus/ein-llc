import { ORIGIN, cliStderr, helpFor, linkHeader, mcpErrorResult, problemWithHelp } from "./problem.mjs";

/**
 * The caller selects a public unit for an exact failure. The response keeps
 * its existing access and cache policy.
 * Publication evidence comes from review of the canonical record and the URLs
 * it will emit. Keep that evidence in source and supply nothing until received.
 * This adapter does no network I/O and never reads request data to select a unit.
 */
export function commonsHelp(unit, publication) {
  if (!unit || !publication || publication.record?.id !== unit.id) return null;

  const signature = unit.extensions["neomorphic:signature"];
  const live = publication.record.extensions;
  const liveSignature = live?.["neomorphic:signature"];
  const help = helpFor(unit);
  if (!liveSignature || Object.keys(signature).length !== Object.keys(liveSignature).length ||
      !Object.entries(signature).every(([key, value]) => liveSignature[key] === value) ||
      live["neomorphic:fix"]?.summary !== unit.extensions["neomorphic:fix"].summary ||
      live["neomorphic:status"] !== help.status ||
      live["neomorphic:updated_at"] !== unit.extensions["neomorphic:updated_at"] ||
      publication.url !== help.url || publication.markdown !== help.markdown) return null;

  const { handoff, ...compactHelp } = help;
  const link = linkHeader(unit);
  const lookup = `${ORIGIN}/commons/q/${signature.key}/`;

  return {
    http({ type, title, status, reason, body }) {
      if (!Number.isInteger(status) || status < 400 || status >= 500 ||
          (Object.hasOwn(body, "status") && body.status !== status) || Object.hasOwn(body, "help")) return null;
      const { detail = reason, ...extra } = body;
      if (typeof detail !== "string") return null;
      const problem = problemWithHelp({ type, title, status, reason: detail, unit, extra });
      return { ...problem, help: compactHelp };
    },
    // Count the final headers for the new body before adding Link. Include the
    // status line, writer defaults and the closing CRLF. With no count, omit Link.
    httpLink(headerBytes, existingLink) {
      const added = Buffer.byteLength(`Link: ${link}\r\n`);
      if (publication.lookup !== lookup || !Number.isSafeInteger(headerBytes) || headerBytes < 0 ||
          String(existingLink ?? "").includes(link) || added >= 200 || headerBytes + added >= 4096) return null;
      return link;
    },
    mcp(reason, structured) {
      const result = mcpErrorResult({ reason, unit, structured });
      return { ...result, structuredContent: { ...result.structuredContent, help: compactHelp } };
    },
    cli(reason) {
      return cliStderr({ reason, unit });
    },
  };
}
