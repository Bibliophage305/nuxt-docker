import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = path.join(ROOT, "bin", "index.mjs");

// A stand-in for docker which records the arguments it is given.
//   STUB_RUNNING: space separated services which `ps -q` reports as running
//   STUB_EXIT:    exit code for anything other than `ps`
const STUB = `#!${process.execPath}
const fs = require("fs");
const args = process.argv.slice(2);
if (args.length === 1) process.exit(0); // "docker compose" availability probe
const command = args.slice(3); // drop: compose -f <file>
if (command[0] === "ps") {
  const running = process.env.STUB_RUNNING.split(" ").filter(Boolean);
  const wanted = command.slice(2);
  const ids = running.filter((s) => !wanted.length || wanted.includes(s));
  if (ids.length) console.log(ids.join("\\n"));
  process.exit(0);
}
fs.appendFileSync(process.env.STUB_LOG, JSON.stringify(command) + "\\n");
process.exit(Number(process.env.STUB_EXIT));
`;

let tmp, project;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nuxt-docker-"));
  project = path.join(tmp, "project");
  fs.mkdirSync(project);
  fs.mkdirSync(path.join(tmp, "bin"));
  fs.writeFileSync(path.join(tmp, "bin", "docker"), STUB, { mode: 0o755 });
});

afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

function addComposeFile() {
  fs.copyFileSync(
    path.join(ROOT, "docker", "docker-compose.yml"),
    path.join(project, "docker-compose.yml")
  );
}

// Run the CLI in the project directory, returning the commands docker received
function run(args, { running = "nuxt-app postgres", exit = 0 } = {}) {
  const log = path.join(tmp, "log");
  fs.rmSync(log, { force: true });
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd: project,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${path.join(tmp, "bin")}${path.delimiter}${process.env.PATH}`,
      STUB_LOG: log,
      STUB_RUNNING: running,
      STUB_EXIT: String(exit),
    },
  });
  const commands = fs.existsSync(log)
    ? fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l))
    : [];
  return { ...result, commands };
}

test("nuxt commands are proxied to the app container", () => {
  addComposeFile();
  const { commands } = run(["dev", "--open"]);
  assert.deepEqual(commands, [["exec", "nuxt-app", "npx", "nuxt", "dev", "--open"]]);
});

test("unknown commands are proxied to docker compose", () => {
  addComposeFile();
  assert.deepEqual(run(["up", "-d"]).commands, [["up", "-d"]]);
});

test("nuxt-build runs nuxt build without passing on its own name", () => {
  addComposeFile();
  for (const name of ["nuxt-build", "nuxi-build"]) {
    const { commands } = run([name, "--prerender"]);
    assert.deepEqual(commands, [["exec", "nuxt-app", "npx", "nuxt", "build", "--prerender"]]);
  }
});

test("nuxt and nuxi run any nuxt command", () => {
  addComposeFile();
  for (const name of ["nuxt", "nuxi"]) {
    const { commands } = run([name, "start", "--port", "3000"]);
    assert.deepEqual(commands, [["exec", "nuxt-app", "npx", "nuxt", "start", "--port", "3000"]]);
  }
});

test("build and start are left to docker compose", () => {
  addComposeFile();
  assert.deepEqual(run(["build"]).commands, [["build"]]);
  assert.deepEqual(run(["start"]).commands, [["start"]]);
});

test("init exits with 0 on success", () => {
  fs.mkdirSync(path.join(project, "my-app")); // normally created by create-nuxt
  assert.equal(run(["init", "my-app"]).status, 0);
});

test("the exit code of a failed command is passed on", () => {
  addComposeFile();
  assert.equal(run(["npm", "test"], { exit: 3 }).status, 3);
});

test("install copies the project files but keeps an existing .env", () => {
  fs.writeFileSync(path.join(project, ".env"), "MINE=1\n");
  assert.equal(run(["install"]).status, 0);
  assert.ok(fs.existsSync(path.join(project, "docker-compose.yml")));
  assert.equal(fs.readFileSync(path.join(project, ".env"), "utf8"), "MINE=1\n");
});

test("init reports a failure to copy the project files", () => {
  // The stub doesn't create my-app, so there is nowhere to copy to
  const { status, stdout } = run(["init", "my-app"]);
  assert.notEqual(status, 0);
  assert.doesNotMatch(stdout, /init complete/);
});

test("arguments are passed on exactly as given", () => {
  addComposeFile();
  const args = ["-e", "console.log('a b', \"$HOME\")", "*", ";", ""];
  assert.deepEqual(run(["node", ...args]).commands, [["exec", "nuxt-app", "node", ...args]]);
});

test("init passes on the exit code when creating the project fails", () => {
  const { status, stdout } = run(["init", "my-app"], { exit: 3 });
  assert.equal(status, 3);
  assert.doesNotMatch(stdout, /init complete/);
});

// Run the command given to `exec postgres` with a psql which prints what it receives
function runPsql(args, env) {
  addComposeFile();
  const [[exec, service, command, ...rest]] = run(["psql", ...args]).commands;
  assert.deepEqual([exec, service], ["exec", "postgres"]);
  fs.writeFileSync(
    path.join(tmp, "bin", "psql"),
    '#!/bin/sh\nprintf "%s\\n" "$PGUSER" "$PGDATABASE" "$@"\n',
    { mode: 0o755 }
  );
  const { stdout } = spawnSync(command, rest, {
    encoding: "utf8",
    env: { PATH: `${path.join(tmp, "bin")}${path.delimiter}${process.env.PATH}`, ...env },
  });
  return stdout.trimEnd().split("\n");
}

test("psql uses the postgres container's credentials", () => {
  assert.deepEqual(runPsql([], { POSTGRES_USER: "me", POSTGRES_DB: "app" }), ["me", "app"]);
  assert.deepEqual(runPsql([], {}), ["postgres", "postgres"]);
});

test("psql passes on its arguments", () => {
  assert.deepEqual(runPsql(["-c", "select 1"], {}), ["postgres", "postgres", "-c", "select 1"]);
});

test("commands need the service they run in to be running", () => {
  addComposeFile();
  const dev = run(["dev"], { running: "postgres" });
  assert.equal(dev.status, 1);
  assert.match(dev.stderr, /nuxt-app container is not running/);
  assert.deepEqual(dev.commands, []);

  assert.equal(run(["psql"], { running: "nuxt-app" }).status, 1);
  assert.equal(run(["psql"], { running: "postgres" }).status, 0);
});

test("init runs create-nuxt with the options it is given", () => {
  fs.mkdirSync(path.join(project, "my app"));
  const prefix = ["run", "--rm", "--build", "nuxt-app-init", "npx", "--yes", "create-nuxt@latest"];
  assert.deepEqual(run(["init", "my app", "-t", "minimal"]).commands, [[...prefix, "my app", "-t", "minimal"]]);
  assert.ok(fs.existsSync(path.join(project, "my app", "docker-compose.yml")));

  const optionFirst = run(["init", "-t", "minimal"]);
  assert.equal(optionFirst.status, 1);
  assert.deepEqual(optionFirst.commands, []);
});

test("init keeps a .env that came with the template", () => {
  fs.mkdirSync(path.join(project, "my-app"));
  fs.writeFileSync(path.join(project, "my-app", ".env"), "MINE=1\n");
  assert.equal(run(["init", "my-app"]).status, 0);
  assert.equal(fs.readFileSync(path.join(project, "my-app", ".env"), "utf8"), "MINE=1\n");
});
