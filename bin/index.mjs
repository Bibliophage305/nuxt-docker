#!/usr/bin/env node

import { spawn, spawnSync } from "child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";

const PACKAGE_DIRECTORY = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const TEMPLATE_DIRECTORY = path.join(PACKAGE_DIRECTORY, "docker");

const COMPOSE_FILENAME = "docker-compose.yml";
// Every name that Docker Compose looks for
const COMPOSE_FILENAMES = ["compose.yaml", "compose.yml", "docker-compose.yml", "docker-compose.yaml"];

// Where `publish` puts a project's own Dockerfile
const PUBLISH_DIRECTORY = ".nuxt-docker";

// "build" and "start" are missing because they are also Docker Compose commands
const NUXT_COMMANDS = [
  "add", "add-template", "analyze", "cleanup", "curl", "dev", "devtools", "docs", "generate",
  "info", "module", "prepare", "preview", "task", "test", "typecheck", "upgrade",
];
const APP_BINARIES = ["node", "npm", "npx", "yarn", "pnpm", "pnpx", "bun", "bunx"];
const POSTGRES_BINARIES = ["psql", "pg_dump", "pg_restore"];

const HELP = `
nuxt-docker - a preconfigured docker environment to interact with Nuxt projects using the Nuxt CLI

QUICK START
Start a new project:
    npx nuxt-docker init <PROJECT>
Or install in an existing project:
    npx nuxt-docker install
Bring up the containers:
    npx nuxt-docker up -d
Start the development site:
    npx nuxt-docker dev

SETUP
    init <PROJECT> [options]    Create a Nuxt project. The options are passed to create-nuxt
    install                     Add nuxt-docker to the Nuxt project in this directory
    publish                     Copy the Dockerfile into the project so that you can change it

NUXT
These commands are passed to the Nuxt CLI in the app container:
    ${NUXT_COMMANDS.slice(0, 9).join(", ")},
    ${NUXT_COMMANDS.slice(9).join(", ")}
Some have other names, to avoid a collision with Docker Compose:
    nuxt-build [args]           Run nuxt build
    nuxt <COMMAND> [args]       Run any Nuxt command, such as nuxt start

APP CONTAINER
    ${APP_BINARIES.join(", ")}
                                Run the binary in the app container
    shell                       Open a shell
    root-shell                  Open a shell as root

POSTGRES CONTAINER
    psql [args]                 Open the Postgres CLI
    pg_dump [args]              Export the database, for example: pg_dump > backup.sql
    pg_restore [args]           Import an archive made by pg_dump
    postgres <COMMAND> [args]   Run any command
    postgres shell              Open a shell

OTHER
    help, --help, -h            Show this message
    --version, -v               Show the version of nuxt-docker
Anything else is passed to Docker Compose, for example: up, down, logs, ps, build
`;

function fail(...lines) {
  for (const line of lines) {
    console.error(line);
  }
  process.exit(1);
}

function composeFileIn(directory) {
  return COMPOSE_FILENAMES.find((filename) => existsSync(path.join(directory, filename)));
}

// The closest directory with a compose file, which is also how Docker Compose finds it
function findProjectDirectory(directory = process.cwd()) {
  if (composeFileIn(directory)) {
    return directory;
  }
  const parent = path.dirname(directory);
  return parent === directory ? undefined : findProjectDirectory(parent);
}

function findDockerCompose() {
  for (const command of [["docker", "compose"], ["docker-compose"]]) {
    const { status } = spawnSync(command[0], [...command.slice(1), "version"], { stdio: "ignore" });
    if (status === 0) {
      return command;
    }
  }
  return fail(
    "Unable to find Docker Compose.",
    "Install Docker from https://docs.docker.com/get-docker/ and check that `docker compose version` works."
  );
}

// The variables used by the compose files
function composeEnvironment(projectDirectory) {
  const published = projectDirectory && path.join(projectDirectory, PUBLISH_DIRECTORY);
  return {
    ...process.env,
    DOCKERFILE_DIRECTORY:
      published && existsSync(path.join(published, "Dockerfile")) ? published : TEMPLATE_DIRECTORY,
    // Windows has no user ids, and there Docker Desktop handles the ownership of files.
    // They can be overridden for rootless Docker, where root is the user on the host
    DOCKER_USER_UID: process.env.DOCKER_USER_UID || String(process.getuid?.() ?? 1000),
    DOCKER_USER_GID: process.env.DOCKER_USER_GID || String(process.getgid?.() ?? 1000),
  };
}

// Run Docker Compose without going through a shell, so that arguments reach it exactly
// as the user gave them. Resolves to its exit code
function dockerCompose(args, env) {
  const [command, ...prefix] = findDockerCompose();
  const child = spawn(command, [...prefix, ...args], { stdio: "inherit", env });

  // The terminal sends ctrl-c to the child too. Wait for it, as `up` stops the containers
  process.on("SIGINT", () => {});
  for (const signal of ["SIGTERM", "SIGHUP"]) {
    process.on(signal, () => child.kill(signal));
  }

  return new Promise((resolve) => {
    child.on("error", (error) => fail(`Unable to run ${command}: ${error.message}`));
    child.on("exit", (code, signal) => resolve(code ?? 128 + os.constants.signals[signal]));
  });
}

function copyTemplate(filename, directory) {
  copyFileSync(path.join(TEMPLATE_DIRECTORY, filename), path.join(directory, filename));
}

function checkNotInstalled(directory) {
  const existing = composeFileIn(directory);
  if (existing) {
    fail(`${existing} already exists in ${directory}`);
  }
}

function copyProjectFiles(directory) {
  copyTemplate(COMPOSE_FILENAME, directory);
  if (existsSync(path.join(directory, ".env"))) {
    console.log(".env already exists in this project, skipping");
  } else {
    copyTemplate(".env", directory);
  }
}

function printNextSteps(title, projectDirectory) {
  const enter = projectDirectory ? `enter the project directory:\n    cd "${projectDirectory}"\n\n` : "";
  console.log(`--------------------------------------

${title}

${enter}to bring the containers up:
    npx nuxt-docker up -d

to start the dev site:
    npx nuxt-docker dev

--------------------------------------`);
}

function install() {
  const directory = process.cwd();
  checkNotInstalled(directory);
  if (!existsSync(path.join(directory, "package.json"))) {
    fail(
      "There is no package.json here. Run this in the root of a Nuxt project, or create one with:",
      "    npx nuxt-docker init <PROJECT>"
    );
  }
  copyProjectFiles(directory);
  printNextSteps("install complete!");
}

async function init([project = "nuxt-app", ...options]) {
  if (project.startsWith("-")) {
    fail(
      "The project directory must come before any options:",
      "    npx nuxt-docker init <PROJECT> [options]"
    );
  }

  // Only the parent directory is available in the container
  const directory = path.resolve(project);
  const parent = path.dirname(directory);
  checkNotInstalled(directory);
  mkdirSync(parent, { recursive: true });

  console.log("\nwelcome to nuxt-docker\n");
  console.log("building the init container then passing you to create-nuxt\n");
  const status = await dockerCompose(
    [
      "-f", path.join(TEMPLATE_DIRECTORY, "docker-compose.init.yml"),
      "run", "--rm", "--build", ...terminalOptions(), "nuxt-app-init",
      "npx", "--yes", "create-nuxt@latest", path.basename(directory), ...options,
    ],
    { ...composeEnvironment(), PARENT_DIRECTORY: parent }
  );
  if (status !== 0) {
    console.error("nuxt-docker: failed to create the project");
    process.exit(status);
  }
  if (!existsSync(directory)) {
    fail("nuxt-docker: the project was not created");
  }

  copyProjectFiles(directory);
  printNextSteps("init complete!", project);
}

function publish() {
  const projectDirectory = findProjectDirectory();
  if (!projectDirectory) {
    fail(...NOT_INSTALLED);
  }
  const directory = path.join(projectDirectory, PUBLISH_DIRECTORY);
  const dockerfile = path.join(PUBLISH_DIRECTORY, "Dockerfile");
  if (existsSync(path.join(projectDirectory, dockerfile))) {
    fail(`${dockerfile} already exists in this project`);
  }
  mkdirSync(directory, { recursive: true });
  copyTemplate("Dockerfile", directory);
  console.log(`Created ${dockerfile}, which is now used to build the app container.`);
  console.log("After changing it, rebuild the container with:");
  console.log("    npx nuxt-docker up -d --build");
}

const NOT_INSTALLED = [
  "Unable to find a Docker Compose file in this directory or any above it.",
  "Add one to an existing Nuxt project with:",
  "    npx nuxt-docker install",
];

// Docker can only allocate a terminal when both ends of the command are one, so turn it
// off when the input or output is piped
function terminalOptions() {
  return process.stdin.isTTY && process.stdout.isTTY ? [] : ["-T"];
}

const inApp = (...command) => ({ service: "nuxt-app", command });
const inPostgres = (...command) => ({ service: "postgres", command });

// Work out which container a command runs in. Returns nothing for Docker Compose commands
function containerCommand(name, args) {
  if (NUXT_COMMANDS.includes(name)) {
    return inApp("npx", "nuxt", name, ...args);
  }
  if (APP_BINARIES.includes(name)) {
    return inApp(name, ...args);
  }
  if (POSTGRES_BINARIES.includes(name)) {
    // Use the credentials that the container itself was configured with
    const credentials =
      'export PGUSER="${POSTGRES_USER:-postgres}"; export PGDATABASE="${POSTGRES_DB:-$PGUSER}"';
    // Unlike the others, pg_restore needs to be told to use a database
    const command = name === "pg_restore" ? 'pg_restore -d "$PGDATABASE"' : name;
    return inPostgres("sh", "-c", `${credentials}; exec ${command} "$@"`, name, ...args);
  }

  switch (name) {
    case "nuxt-build":
    case "nuxi-build": // the name before nuxi became nuxt
      return inApp("npx", "nuxt", "build", ...args);

    case "nuxt":
    case "nuxi": // the name before nuxi became nuxt
      return inApp("npx", "nuxt", ...args);

    case "shell":
    case "bash":
      return inApp("bash", ...args);

    case "root-shell":
      return { ...inApp("bash", ...args), options: ["--user", "root"] };

    case "postgres":
      if (args.length === 0) {
        fail("Give a command to run in the postgres container, or use psql to open the Postgres CLI");
      }
      return ["shell", "bash"].includes(args[0])
        ? inPostgres("bash", ...args.slice(1))
        : inPostgres(...args);
  }
}

async function runInContainer({ service, command, options = [] }, env) {
  const status = await dockerCompose(
    ["exec", ...terminalOptions(), ...options, service, ...command],
    env
  );
  // Most failures come from the command itself, which has already explained them
  if (status !== 0 && !isRunning(service, env)) {
    console.error(`\nThe ${service} container is not running. Bring it up with:`);
    console.error("    npx nuxt-docker up -d");
  }
  return status;
}

function isRunning(service, env) {
  const [command, ...prefix] = findDockerCompose();
  const { status, stdout } = spawnSync(command, [...prefix, "ps", "-q", service], {
    stdio: ["ignore", "pipe", "ignore"],
    env,
  });
  // If the check itself failed then the cause is something else
  return status !== 0 || stdout.toString().trim() !== "";
}

async function main([name, ...args]) {
  switch (name) {
    case undefined:
    case "help":
    case "--help":
    case "-h":
      return console.log(HELP);

    case "--version":
    case "-v":
      return console.log(JSON.parse(readFileSync(path.join(PACKAGE_DIRECTORY, "package.json"), "utf8")).version);

    case "install":
      return install();

    case "init":
      return init(args);

    case "publish":
      return publish();
  }

  const projectDirectory = findProjectDirectory();
  const env = composeEnvironment(projectDirectory);
  const target = containerCommand(name, args);
  // The compose file can also be chosen with COMPOSE_FILE
  if (target && !projectDirectory && !process.env.COMPOSE_FILE) {
    fail(...NOT_INSTALLED);
  }

  process.exitCode = target ? await runInContainer(target, env) : await dockerCompose([name, ...args], env);
}

await main(process.argv.slice(2));
