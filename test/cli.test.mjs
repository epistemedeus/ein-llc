import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { promisify } from "node:util";

const exec = promisify(execFile);
const route = ["ein-route", "--has-ssn-or-itin", "false", "--principal-business-in-us", "false"];
const path = "/api/agent/v1/ein-route?hasSsnOrItin=false&principalBusinessInUs=false";

test("the launcher forwards formation only when supplied and refuses bad input locally", async t => {
  const requests = [];
  const replies = new Map([
    [path, { formationQuestion: "Was the company formed in the US?" }],
    [path + "&entityFormedInUs=true", { input: { entityFormedInUs: true }, eligibleChannels: ["fax", "mail"] }],
    [path + "&entityFormedInUs=false", { input: { entityFormedInUs: false } }],
  ]);
  const server = createServer((req, res) => {
    requests.push([req.method, req.url, req.headers.authorization]);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(replies.get(req.url)));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const env = { EIN_LLC_ORIGIN: `http://127.0.0.1:${server.address().port}` };
  const run = (...args) => exec(process.execPath, ["bin/ein-llc.mjs", ...args], { env, timeout: 10000 });

  const version = await run("--version");
  assert.deepEqual(version, await run("version"));
  assert.equal(JSON.parse(version.stdout).data.cli, "0.2.3");
  assert.match((await run("--help")).stdout, /ein-llc 0\.2\.3/);
  assert.match((await run("help", "ein-route")).stdout, /--entity-formed-in-us/);

  assert.deepEqual(requests, []);
  for (const value of ["true", "false"]) {
    const expected = `${path}&entityFormedInUs=${value}`;
    const { stdout, stderr } = await run(...route, "--entity-formed-in-us", value);
    assert.equal(stderr, "");
    assert.deepEqual(requests.splice(0), [["GET", expected, undefined]]);
    const result = JSON.parse(stdout);
    assert.equal(result.ok, true);
    assert.deepEqual(result.data, replies.get(expected));
  }
  const result = JSON.parse((await run(...route)).stdout);
  assert.deepEqual(requests.splice(0), [["GET", path, undefined]]);
  assert.deepEqual(result.data, replies.get(path));
  assert.equal(result.next[0].command, "ein-llc help ein-route");

  for (const args of [[], ["yes"], ["true", "--entity-formed-in-us", "false"]]) {
    await assert.rejects(run(...route, "--entity-formed-in-us", ...args), error => {
      assert.equal(error.code, 2);
      assert.equal(JSON.parse(error.stdout).error.code, "invalid_input");
      return true;
    });
  }
  assert.deepEqual(requests, []);
});

test("a saved non-claimable assessment overrides stale prepare hints without calling the service", async t => {
  const dir = mkdtempSync(join(tmpdir(), "ein-task-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const requests = [];
  const server = createServer((req, res) => {
    requests.push([req.method, req.url]);
    res.writeHead(400).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());

  const file = join(dir, "task.json");
  const key = "synthetic-caller";
  const origin = `http://127.0.0.1:${server.address().port}`;
  const record = JSON.stringify({
    schema: "ein.activation-continuation.v1",
    customerKeyHash: createHash("sha256").update(key).digest("hex"),
    taskId: "saved-task", operationId: "task:saved-task", lane: "disposable_owner_qa",
    apiOrigin: origin, catalog: { routes: { prepare: "/api/agent/v1/applications" } },
    phase: "assessed", applicationId: null,
    assessment: { id: "sample", outcome: "already_satisfied", terminal: false, nextSteps: ["Review the result."] },
    nextAction: { kind: "prepare_for_human_claim" },
    offer: { stale: true },
  });
  writeFileSync(file, record, { mode: 0o600 });
  const run = (...args) => exec(process.execPath, ["bin/ein-llc.mjs", ...args, "--task-file", file], {
    env: { EIN_LLC_ORIGIN: origin, EIN_CONTINUATION_CUSTOMER_KEY: key }, timeout: 10000,
  });

  const shown = JSON.parse((await run("task", "show")).stdout);
  const view = shown.data.continuation;
  assert.equal(view.nextAction.kind, "stop");
  assert.equal(view.nextAction.instruction, "Review the result.");
  assert.equal(view.assessment.terminal, true);
  assert.equal(view.offer, null);
  assert.deepEqual(shown.next ?? [], []);
  for (const flags of [[], ["--yes"]]) {
    await assert.rejects(run("prepare", "--intended-email", "owner@example.invalid", ...flags), error => {
      assert.equal(error.code, 2);
      const refusal = JSON.parse(error.stdout).error;
      assert.equal(refusal.code, "prepare_refused");
      assert.equal(refusal.recovery.action, "stop");
      return true;
    });
  }
  assert.deepEqual(requests, []);
  assert.equal(readFileSync(file, "utf8"), record);
});
