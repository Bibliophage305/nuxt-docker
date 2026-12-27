#!/usr/bin/env node

import { spawnSync } from "child_process";
import { existsSync, copyFileSync } from "fs";
import { config } from "dotenv";
import { fileURLToPath } from "url";
import * as os from "os";
import * as path from "path";

function help() {
  console.log("");
  console.log("nuxi-docker - a preconfigured docker environment to interact with Nuxt projects using the Nuxt CLI");
  console.log("");
  console.log("QUICK START");
  console.log("Start a new project:");
  console.log("    npx nuxi-docker init <PROJECT>");
  console.log("Or install in an existing project:");
  console.log("    npx nuxi-docker install");
  console.log("Bring up the containers:");
  console.log("    npx nuxi-docker up -d");
  console.log("");
  console.log("Start the development site:");
  console.log("    npx nuxi-docker dev");
  console.log("");
  console.log("INITIALISATION");
  console.log("To create a new Nuxt.js project and set it up within the Nuxi-Docker environment:");
  console.log("    npx nuxi-docker init <PROJECT> [options]");
  console.log("The options are passed to create-nuxt.");
  console.log("");
  console.log("INSTALLATION");
  console.log("To integrate Nuxi-Docker into an existing Nuxt.js project:");
  console.log("    npx nuxi-docker install");
  console.log("");
  console.log("COMMANDS PROXIED TO NUXT");
  console.log("The following commands are proxied directly to the Nuxt CLI in the app container:");
  console.log("    add, add-template, analyze, cleanup, curl, dev, devtools, docs, generate, info, module, prepare, preview, task, test, typecheck, and upgrade");
  console.log("Usage:");
  console.log("    npx nuxi-docker <COMMAND> [args]");
  console.log("");
  console.log("NUXT BUILD");
  console.log("To run Nuxt's build command in the app container (the name avoids a collision with docker compose build):");
  console.log("    npx nuxi-docker nuxt-build [args]");
  console.log("Any other Nuxt command, such as start, can be run with:");
  console.log("    npx nuxi-docker nuxt <COMMAND> [args]");
  console.log("");
  console.log("COMMANDS PROXIED TO BINARIES IN THE APP CONTAINER");
  console.log("The commands 'node', 'npm', 'npx', 'yarn', 'pnpm', 'pnpx', 'bun', and 'bunx' are proxied to the binaries in the app container.");
  console.log("Usage:");
  console.log("    npx nuxi-docker <COMMAND> [args]");
  console.log("");
  console.log("SHELL ACCESS");
  console.log("Initiate a terminal in the app container:");
  console.log("    npx nuxi-docker shell");
  console.log("");
  console.log("POSTGRES OPERATIONS");
  console.log("Commands prefixed with 'postgres' are forwarded to the Postgres container:");
  console.log("    npx nuxi-docker postgres [args]");
  console.log("    npx nuxi-docker postgres shell");
  console.log("    npx nuxi-docker psql [args]");
  console.log("");
  console.log("DOCKER COMPOSE PROXY");
  console.log("Any other command is proxied to Docker Compose.");
  console.log("");
  process.exit(0);
}

if (process.argv.length < 3) {
  help();
}

if (process.argv[2] == "help") {
  help();
}

function composeFileExists(composeFilename) {
  // Check if the Docker Compose file exists
  if (!existsSync(composeFilename)) {
    console.error(`Unable to find Docker Compose file: '${composeFilename}'`);
    process.exit(1);
  }  
}

// Define Docker Compose command prefix
const DOCKER_COMPOSE =
  spawnSync("docker", ["compose"], { stdio: "ignore" }).status === 0
    ? ["docker", "compose"]
    : ["docker-compose"];

const __dirname = path.join(fileURLToPath(import.meta.url), "..", "..");
const DOCKERFILE_DIRECTORY = path.join(__dirname, "docker");

const env_variables = {
  DOCKERFILE_DIRECTORY,
  DOCKER_USER_UID: String(process.getuid()),
  DOCKER_USER_GID: String(process.getgid()),
};

// Run Docker Compose without going through a shell, so that arguments reach it
// exactly as the user gave them
function dockerCompose(composeFile, args, stdio = "inherit") {
  const [command, ...prefix] = DOCKER_COMPOSE;
  const result = spawnSync(command, [...prefix, "-f", composeFile, ...args], {
    stdio,
    env: { ...process.env, ...env_variables },
  });
  if (result.error) {
    console.error(`Unable to run ${DOCKER_COMPOSE.join(" ")}: ${result.error.message}`);
    process.exit(1);
  }
  // The status is null if the command was killed by a signal
  const status = result.status ?? 128 + os.constants.signals[result.signal];
  return { status, stdout: result.stdout };
}

const COMPOSE_FILENAME = "docker-compose.yml";

function copyProjectFiles(projectDirectory) {
  const source = path.join(__dirname, "docker");
  copyFileSync(path.join(source, COMPOSE_FILENAME), path.join(projectDirectory, COMPOSE_FILENAME));
  if (existsSync(path.join(projectDirectory, ".env"))) {
    console.log(".env already exists in this project, skipping");
  } else {
    copyFileSync(path.join(source, ".env"), path.join(projectDirectory, ".env"));
  }
}

// install command
if (process.argv[2] == "install") {
  if (existsSync(COMPOSE_FILENAME)) {
    console.log(`${COMPOSE_FILENAME} already exists in this project`);
    process.exit(1);
  }
  copyProjectFiles(process.cwd());

  console.log("--------------------------------------");
  console.log("");
  console.log("install complete!");
  console.log("");
  console.log("to bring the containers up:");
  console.log("    npx nuxi-docker up -d");
  console.log("");
  console.log("to start the dev site:");
  console.log("    npx nuxi-docker dev");
  console.log("");
  console.log("--------------------------------------");

  process.exit(0);
}

// init command
if (process.argv[2] === "init") {
  console.log("")
  console.log("welcome to nuxi-docker")
  console.log("")
  const [PROJECT_DIRECTORY = "nuxt-app", ...options] = process.argv.slice(3);
  if (PROJECT_DIRECTORY.startsWith("-")) {
    console.error("The project directory must come before any options:");
    console.error("    npx nuxi-docker init <PROJECT> [options]");
    process.exit(1);
  }
  console.log("building the init container then passing you to create-nuxt")
  console.log("")
  const PARENT_DIRECTORY = process.cwd();
  const COMPOSE_FILE = path.join(
    __dirname,
    "docker",
    "docker-compose.init.yml"
  );
  composeFileExists(COMPOSE_FILE);

  env_variables.PARENT_DIRECTORY = PARENT_DIRECTORY;

  const { status } = dockerCompose(COMPOSE_FILE, [
    "run", "--rm", "--build", "nuxt-app-init",
    "npx", "--yes", "create-nuxt@latest", PROJECT_DIRECTORY, ...options,
  ]);
  if (status !== 0) {
    console.error("nuxi-docker: failed to create the project");
    process.exit(status);
  }

  copyProjectFiles(path.join(PARENT_DIRECTORY, PROJECT_DIRECTORY));

  console.log("--------------------------------------");
  console.log("");
  console.log("init complete!");
  console.log("");
  console.log("enter the project directory:");
  console.log(`    cd ${PROJECT_DIRECTORY}`);
  console.log("");
  console.log("to bring the containers up:");
  console.log("    npx nuxi-docker up -d");
  console.log("");
  console.log("to start the dev site:");
  console.log("    npx nuxi-docker dev");
  console.log("");
  console.log("--------------------------------------");

  process.exit(0);
}

config();

const COMPOSE_FILE = COMPOSE_FILENAME;

// Check if the Docker Compose file exists
composeFileExists(COMPOSE_FILE);

const args = [];

function serviceIsRunning(service) {
  // If `docker compose ps -q <service>` returns nothing then its container is not running,
  // so there is nothing to execute the command in
  const { status, stdout } = dockerCompose(COMPOSE_FILE, ["ps", "-q", service], ["inherit", "pipe", "inherit"]);
  if (status !== 0) {
    process.exit(status);
  }
  if (stdout.toString().trim().length == 0) {
    console.error(`The ${service} container is not running.`);
    console.error("Bring the container up with npx nuxi-docker up -d");
    process.exit(1);
  }
}

switch (process.argv[2]) {

  // Intercept the nuxt commands and proxy them to the nuxt cli on the app container.
  // "build" and "start" are missing because they are also Docker Compose commands
  case "add":
  case "add-template":
  case "analyze":
  case "cleanup":
  case "curl":
  case "dev":
  case "devtools":
  case "docs":
  case "generate":
  case "info":
  case "module":
  case "prepare":
  case "preview":
  case "task":
  case "test":
  case "typecheck":
  case "upgrade":
    serviceIsRunning("nuxt-app");
    args.push("exec", "nuxt-app", "npx", "nuxt", ...process.argv.slice(2));
    break;

  // Proxy build to the nuxt cli on the app container
  case "nuxt-build":
  case "nuxi-build": // the name before nuxi became nuxt
    serviceIsRunning("nuxt-app");
    args.push("exec", "nuxt-app", "npx", "nuxt", "build", ...process.argv.slice(3));
    break;

  // Proxy any command to the nuxt cli on the app container
  case "nuxt":
  case "nuxi": // the name before nuxi became nuxt
    serviceIsRunning("nuxt-app");
    args.push("exec", "nuxt-app", "npx", "nuxt", ...process.argv.slice(3));
    break;

  // Proxy commands to appropriate binaries and applications on the application container
  case "node":
  case "npm":
  case "npx":
  case "yarn":
  case "pnpm":
  case "pnpx":
  case "bun":
  case "bunx":
    serviceIsRunning("nuxt-app");
    args.push("exec", "nuxt-app", process.argv[2], ...process.argv.slice(3));
    break;

  // Initiate a PostgreSQL CLI terminal session within the postgres container, using
  // the credentials that the container itself was configured with
  case "psql":
    serviceIsRunning("postgres");
    args.push(
      "exec",
      "postgres",
      "sh",
      "-c",
      'export PGUSER="${POSTGRES_USER:-postgres}"; export PGDATABASE="${POSTGRES_DB:-$PGUSER}"; exec psql "$@"',
      "psql",
      ...process.argv.slice(3)
    );
    break;

  // Initiate a shell within the application container
  case "shell":
  case "bash":
    serviceIsRunning("nuxt-app");
    args.push("exec", "nuxt-app", "/bin/sh", ...process.argv.slice(3));
    break;

  // Proxy commands to the postgres container
  case "postgres":
    serviceIsRunning("postgres");
    args.push("exec", "postgres");

    switch (process.argv[3]) {
      // Initiate a Bash shell within the postgres container
      case "shell":
      case "bash":
        args.push("/bin/sh", ...process.argv.slice(4));
        break;

      // Proxy the rest of the command to the postgres container
      default:
        args.push(...process.argv.slice(3));
        break;
    }
    break;

  // Proxy anything else to docker-compose
  default:
    args.push(...process.argv.slice(2));
    break;
}

// Run Docker Compose with the defined arguments
const { status } = dockerCompose(COMPOSE_FILE, args);
if (status !== 0) {
  console.error("");
  console.error("nuxi-docker: failed to execute this command:");
  console.error(`    ${DOCKER_COMPOSE.join(" ")} -f ${COMPOSE_FILE} ${args.join(" ")}`);
  console.error("");
  console.error("npx nuxi-docker help for a list of valid commands");
  process.exit(status);
}
