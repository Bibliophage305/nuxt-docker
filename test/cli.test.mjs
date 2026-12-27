import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = path.join(ROOT, "bin", "index.mjs");

// A stand-in for docker which records the arguments it is given.
//   STUB_RUNNING: space separated services which `ps -q` reports as running
//   STUB_EXIT:    exit code for anything else
//   STUB_CREATE:  a directory to create, as create-nuxt would
const STUB = `#!${process.execPath}
const fs = require("fs");
const args = process.argv.slice(2);
const command = args.slice(1); // drop: compose
if (command[0] === "version" && command.length === 1) process.exit(0); // availability check
if (command[0] === "ps") {
  const running = process.env.STUB_RUNNING.split(" ").filter(Boolean);
  const wanted = command.slice(2);
  const ids = running.filter((s) => !wanted.length || wanted.includes(s));
  if (ids.length) console.log(ids.join("\\n"));
  process.exit(0);
}
fs.appendFileSync(process.env.STUB_LOG, JSON.stringify(command) + "\\n");
const { DOCKERFILE_DIRECTORY, DOCKER_USER_UID, PARENT_DIRECTORY } = process.env;
fs.writeFileSync(process.env.STUB_LOG + ".env", JSON.stringify({ DOCKERFILE_DIRECTORY, DOCKER_USER_UID, PARENT_DIRECTORY }));
if (process.env.STUB_CREATE) fs.mkdirSync(process.env.STUB_CREATE, { recursive: true });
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

// The tests don't have a terminal, so exec is always given -T
const inApp = (...command) => ["exec", "-T", "nuxt-app", ...command];
const inPostgres = (...command) => ["exec", "-T", "postgres", ...command];

// Run the CLI in the project directory, returning the commands docker received
function run(args, { running = "nuxt-app postgres", exit = 0, create = "", cwd = project, env = {} } = {}) {
  const log = path.join(tmp, "log");
  fs.rmSync(log, { force: true });
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${path.join(tmp, "bin")}${path.delimiter}${process.env.PATH}`,
      STUB_LOG: log,
      STUB_RUNNING: running,
      STUB_EXIT: String(exit),
      STUB_CREATE: create,
      ...env,
    },
  });
  const commands = fs.existsSync(log)
    ? fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l))
    : [];
  const dockerEnv = fs.existsSync(`${log}.env`) ? JSON.parse(fs.readFileSync(`${log}.env`, "utf8")) : {};
  return { ...result, commands, dockerEnv };
}

test("nuxt commands are proxied to the app container", () => {
  addComposeFile();
  assert.deepEqual(run(["dev", "--open"]).commands, [inApp("npx", "nuxt", "dev", "--open")]);
});

test("nuxt-build runs nuxt build without passing on its own name", () => {
  addComposeFile();
  for (const name of ["nuxt-build", "nuxi-build"]) {
    assert.deepEqual(run([name, "--prerender"]).commands, [inApp("npx", "nuxt", "build", "--prerender")]);
  }
});

test("nuxt and nuxi run any nuxt command", () => {
  addComposeFile();
  for (const name of ["nuxt", "nuxi"]) {
    assert.deepEqual(run([name, "start"]).commands, [inApp("npx", "nuxt", "start")]);
  }
});

test("anything else is left to docker compose, including build and start", () => {
  addComposeFile();
  for (const args of [["build"], ["start"], ["up", "-d"], ["-f", "other.yml", "ps"]]) {
    assert.deepEqual(run(args).commands, [args]);
  }
});

test("shells open bash in the right container", () => {
  addComposeFile();
  assert.deepEqual(run(["shell", "-c", "ls"]).commands, [inApp("bash", "-c", "ls")]);
  assert.deepEqual(run(["root-shell"]).commands, [["exec", "-T", "--user", "root", "nuxt-app", "bash"]]);
  assert.deepEqual(run(["postgres", "shell"]).commands, [inPostgres("bash")]);
  assert.deepEqual(run(["postgres", "ls", "-l"]).commands, [inPostgres("ls", "-l")]);
  assert.equal(run(["postgres"]).status, 1);
});

test("arguments are passed on exactly as given", () => {
  addComposeFile();
  const args = ["-e", "console.log('a b', \"$HOME\")", "*", ";", ""];
  assert.deepEqual(run(["node", ...args]).commands, [inApp("node", ...args)]);
});

test("the exit code of a failed command is passed on without extra output", () => {
  addComposeFile();
  const { status, stderr } = run(["npm", "test"], { exit: 3 });
  assert.equal(status, 3);
  assert.equal(stderr, "");
});

test("a failure explains when the container isn't running", () => {
  addComposeFile();
  assert.match(run(["dev"], { running: "postgres", exit: 1 }).stderr, /nuxt-app container is not running/);
  assert.match(run(["psql"], { running: "nuxt-app", exit: 1 }).stderr, /postgres container is not running/);
});

test("help and version work without a project or docker", () => {
  const env = { PATH: "" };
  for (const args of [[], ["help"], ["--help"], ["-h"]]) {
    const { status, stdout } = run(args, { env });
    assert.equal(status, 0);
    assert.match(stdout, /QUICK START/);
  }
  const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(run(["--version"], { env }).stdout.trim(), version);
});

test("a missing docker is explained", () => {
  addComposeFile();
  const { status, stderr } = run(["up"], { env: { PATH: "" } });
  assert.equal(status, 1);
  assert.match(stderr, /Unable to find Docker Compose/);
});

test("a missing compose file is explained", () => {
  const { status, stderr, commands } = run(["dev"]);
  assert.equal(status, 1);
  assert.match(stderr, /nuxt-docker install/);
  assert.deepEqual(commands, []);
});

test("commands work from a subdirectory and with every compose file name", () => {
  const cwd = path.join(project, "app", "pages");
  fs.mkdirSync(cwd, { recursive: true });
  for (const name of ["compose.yaml", "compose.yml", "docker-compose.yml", "docker-compose.yaml"]) {
    fs.writeFileSync(path.join(project, name), "");
    assert.deepEqual(run(["dev"], { cwd }).commands, [inApp("npx", "nuxt", "dev")]);
    fs.rmSync(path.join(project, name));
  }
});

test("the user id can be overridden", () => {
  addComposeFile();
  assert.equal(run(["up"]).dockerEnv.DOCKER_USER_UID, String(process.getuid()));
  assert.equal(run(["up"], { env: { DOCKER_USER_UID: "0" } }).dockerEnv.DOCKER_USER_UID, "0");
});

test("publish makes the project use its own Dockerfile", () => {
  assert.equal(run(["publish"]).status, 1);
  addComposeFile();
  assert.equal(run(["up"]).dockerEnv.DOCKERFILE_DIRECTORY, path.join(ROOT, "docker"));
  assert.equal(run(["publish"]).status, 0);
  assert.equal(run(["up"]).dockerEnv.DOCKERFILE_DIRECTORY, fs.realpathSync(path.join(project, ".nuxt-docker")));
  assert.equal(run(["publish"]).status, 1, "doesn't overwrite changes");
});

test("install copies the project files but keeps an existing .env", () => {
  fs.writeFileSync(path.join(project, "package.json"), "{}");
  fs.writeFileSync(path.join(project, ".env"), "MINE=1\n");
  assert.equal(run(["install"]).status, 0);
  assert.ok(fs.existsSync(path.join(project, "docker-compose.yml")));
  assert.equal(fs.readFileSync(path.join(project, ".env"), "utf8"), "MINE=1\n");
});

test("install refuses to replace a compose file or run outside a project", () => {
  assert.match(run(["install"]).stderr, /no package.json/);
  fs.writeFileSync(path.join(project, "package.json"), "{}");
  fs.writeFileSync(path.join(project, "compose.yaml"), "mine");
  assert.match(run(["install"]).stderr, /compose.yaml already exists/);
  assert.ok(!fs.existsSync(path.join(project, "docker-compose.yml")));
});

test("init runs create-nuxt in the parent of any kind of path", () => {
  const root = fs.realpathSync(tmp);
  for (const [target, directory] of [
    ["my app", path.join(root, "project", "my app")],
    ["../sibling", path.join(root, "sibling")],
    ["new/nested", path.join(root, "project", "new", "nested")],
    [path.join(root, "absolute"), path.join(root, "absolute")],
  ]) {
    const { status, commands, dockerEnv } = run(["init", target, "-t", "minimal"], { create: directory });
    assert.equal(status, 0);
    assert.equal(dockerEnv.PARENT_DIRECTORY, path.dirname(directory));
    assert.deepEqual(commands[0].slice(2), [
      "run", "--rm", "--build", "-T", "nuxt-app-init",
      "npx", "--yes", "create-nuxt@latest", path.basename(directory), "-t", "minimal",
    ]);
    assert.ok(fs.existsSync(path.join(directory, "docker-compose.yml")));
  }
});

test("init keeps a .env that came with the template", () => {
  const directory = path.join(project, "my-app");
  fs.mkdirSync(directory);
  fs.writeFileSync(path.join(directory, ".env"), "MINE=1\n");
  assert.equal(run(["init", "my-app"]).status, 0);
  assert.equal(fs.readFileSync(path.join(directory, ".env"), "utf8"), "MINE=1\n");
});

test("init reports failures", () => {
  assert.equal(run(["init", "my-app"], { exit: 3 }).status, 3);
  assert.match(run(["init", "my-app"]).stderr, /was not created/);
  assert.match(run(["init", "-t", "minimal"]).stderr, /must come before/);

  fs.mkdirSync(path.join(project, "existing"));
  fs.writeFileSync(path.join(project, "existing", "compose.yml"), "");
  const existing = run(["init", "existing"]);
  assert.equal(existing.status, 1);
  assert.deepEqual(existing.commands, [], "stops before building the image");
});

test("signals are passed on so that docker compose can finish", async () => {
  addComposeFile();
  const log = path.join(tmp, "signal");
  fs.writeFileSync(
    path.join(tmp, "bin", "docker"),
    `#!${process.execPath}
const fs = require("fs");
if (process.argv[3] === "version") process.exit(0);
process.on("SIGTERM", () => setTimeout(() => { fs.writeFileSync(${JSON.stringify(log)}, "stopped"); process.exit(5); }, 200));
setInterval(() => {}, 1000);
console.log("ready");
`
  );
  const child = spawn(process.execPath, [CLI, "up"], {
    cwd: project,
    env: { ...process.env, PATH: path.join(tmp, "bin") },
  });
  await once(child.stdout, "data");
  child.kill("SIGINT"); // the terminal would send this to docker compose itself
  child.kill("SIGTERM");
  const [status] = await once(child, "exit");
  assert.equal(status, 5);
  assert.equal(fs.readFileSync(log, "utf8"), "stopped");
});

// Run the command given to `exec postgres` with a binary which prints what it receives
function runPostgres(name, args, env) {
  addComposeFile();
  const [[, , service, command, ...rest]] = run([name, ...args]).commands;
  assert.equal(service, "postgres");
  fs.writeFileSync(
    path.join(tmp, "bin", name),
    '#!/bin/sh\nprintf "%s\\n" "$PGUSER" "$PGDATABASE" "$@"\n',
    { mode: 0o755 }
  );
  const { stdout } = spawnSync(command, rest, {
    encoding: "utf8",
    env: { PATH: `${path.join(tmp, "bin")}${path.delimiter}${process.env.PATH}`, ...env },
  });
  return stdout.trimEnd().split("\n");
}

test("postgres tools use the container's credentials and pass on arguments", () => {
  assert.deepEqual(runPostgres("psql", [], { POSTGRES_USER: "me", POSTGRES_DB: "app" }), ["me", "app"]);
  assert.deepEqual(runPostgres("psql", ["-c", "select 1"], {}), ["postgres", "postgres", "-c", "select 1"]);
  assert.deepEqual(runPostgres("pg_dump", ["-Fc"], {}), ["postgres", "postgres", "-Fc"]);
  assert.deepEqual(runPostgres("pg_restore", ["--clean"], {}), ["postgres", "postgres", "-d", "postgres", "--clean"]);
});
