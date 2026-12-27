# Nuxt-Docker

Nuxt-Docker is a preconfigured Docker development environment for Nuxt.js projects, with a drop-in replacement for the Nuxt CLI.

Inspired by [Laravel Sail](https://laravel.com/docs/sail) and [Vessel](https://vessel.shippingdocker.com/).

> Nuxt-Docker used to be called `nuxi-docker`. See [moving from `nuxi-docker`](#moving-from-nuxi-docker) if you have an existing project.

## Quick Start

Create a new Nuxt.js project:

```bash
npx nuxt-docker init my-project
```

Bring up the Docker environment:

```bash
npx nuxt-docker up -d
```

Use `nuxt-docker` as a drop-in replacement for `nuxt`:

```bash
npx nuxt-docker dev
```

## Requirements

- [Docker](https://docs.docker.com/get-docker/) with Docker Compose v2
- Node.js 18 or newer, to run `npx`

## Installation

### Creating a New Project

```bash
npx nuxt-docker init <PROJECT> [options]
```

This creates the project with [`create-nuxt`](https://nuxt.com/docs/getting-started/installation), then copies a `docker-compose.yml` and `.env` into it. Any options are passed to `create-nuxt`, for example to choose a template and package manager:

```bash
npx nuxt-docker init my-project --template minimal --packageManager pnpm
```

### Installing Nuxt-Docker in an Existing Nuxt Project

Run this in the root of the project:

```bash
npx nuxt-docker install
```

It adds a `docker-compose.yml`, and a `.env` if you don't have one.

## Usage

Start the containers, then the development server:

```bash
npx nuxt-docker up -d
npx nuxt-docker dev
```

Commands can be run from any directory in the project. Those that run in the app container always run in the root of the project.

### Nuxt

These commands are passed to the [Nuxt CLI](https://nuxt.com/docs/api/commands) in the app container: `add`, `add-template`, `analyze`, `cleanup`, `curl`, `dev`, `devtools`, `docs`, `generate`, `info`, `module`, `prepare`, `preview`, `task`, `test`, `typecheck` and `upgrade`.

`build` and `start` are Docker Compose commands, so Nuxt's have other names:

```bash
npx nuxt-docker nuxt-build [args]
npx nuxt-docker nuxt start
```

`nuxt` runs any Nuxt command. The older names `nuxi` and `nuxi-build` still work.

### Node and Package Managers

`node`, `npm`, `npx`, `yarn`, `pnpm`, `pnpx`, `bun` and `bunx` run in the app container:

```bash
npx nuxt-docker npm install
```

Install dependencies this way rather than on your computer. Some packages include binaries for one operating system, so those installed on macOS or Windows won't work in the container.

### Shells

```bash
npx nuxt-docker shell            # the app container
npx nuxt-docker root-shell       # the app container, as root
npx nuxt-docker postgres shell   # the Postgres container
```

### Postgres

The app container has the connection details in `DATABASE_URL`, and in the `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD` and `PGDATABASE` variables that most Postgres clients use by default. Inside the containers the host is `postgres`. From your computer, connect to `localhost` on `POSTGRES_PORT`.

```bash
npx nuxt-docker psql                          # open the Postgres CLI
npx nuxt-docker psql -c 'select 1'
npx nuxt-docker psql < schema.sql
npx nuxt-docker pg_dump -Fc > backup.dump     # export the database
npx nuxt-docker pg_restore --clean --if-exists < backup.dump
npx nuxt-docker postgres <COMMAND> [args]     # run any command in the container
```

### Docker Compose

Any other command is passed to Docker Compose, such as `up`, `down`, `ps`, `logs` and `build`. Note that `down -v` deletes the database.

## Configuration

These are read from the `.env` of the project. Run `npx nuxt-docker up -d` after changing them, adding `--build` for `APP_NODE_VERSION`.

| Variable | Default | |
|---|---|---|
| `APP_PORT` | `3000` | Port of the app on your computer |
| `POSTGRES_PORT` | `5432` | Port of Postgres on your computer |
| `HMR_PORT` | `24678` | Port for hot module replacement, only used before Nuxt 4.5 |
| `BIND_ADDRESS` | `127.0.0.1` | Set to `0.0.0.0` to let other devices on your network connect. This includes the database, so change its password first |
| `APP_NODE_VERSION` | `26` | Version of Node in the app container, 22 or newer |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DATABASE` | `postgres` | Only used when the database is first created |
| `DATABASE_URL` | Made from the above | Set this if the password has characters that need to be escaped in a URL |

### Running Several Projects at Once

Give each project its own `APP_PORT`, `HMR_PORT` and `POSTGRES_PORT`. The development server still says that it's on port 3000, because that is its port inside the container.

Before Nuxt 4.5, also use `HMR_PORT` in `nuxt.config.ts`:

```ts
export default defineNuxtConfig({
  vite: {
    server: {
      hmr: { port: Number(process.env.HMR_PORT) || 24678 },
    },
  },
});
```

### Changing the Containers

Edit `docker-compose.yml`, or add a `docker-compose.override.yml`, to change or add services. Services running on your computer are available to the app at `host.docker.internal`.

To install something in the app container, copy its Dockerfile into the project:

```bash
npx nuxt-docker publish
```

Edit `.nuxt-docker/Dockerfile`, for example to build native packages from source:

```dockerfile
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++
```

Then run `npx nuxt-docker up -d --build`. Delete the file to go back to the default.

### Rootless Docker

With rootless Docker, root in the container is your own user. Set this in your shell, for example in `~/.bashrc`, so that files belong to you:

```bash
export DOCKER_USER_UID=0 DOCKER_USER_GID=0
```

## Upgrading

### Moving from `nuxi-docker`

Use `npx nuxt-docker` wherever you used `npx nuxi-docker`. The commands and your project's `docker-compose.yml` and `.env` all keep working. If you installed the old package, replace it:

```bash
npm uninstall nuxi-docker
npm install --save-dev nuxt-docker
```

Then rebuild the image as described below.

### Upgrading an Existing Project

**From 0.2.0 or earlier, check who can reach your database.** Those versions let any device on your network connect to it, with the password `postgres`. To limit it to your computer, change the ports of `postgres` in `docker-compose.yml`, then run `npx nuxt-docker up -d`:

```yaml
    ports:
      - "127.0.0.1:${POSTGRES_PORT:-5432}:5432"
```

`docker-compose.yml` is copied into your project, so it isn't changed when Nuxt-Docker is updated. To get the improvements to it, compare it with the [current version](docker/docker-compose.yml). The app image does come from Nuxt-Docker, so rebuild it to get the latest version of Node:

```bash
npx nuxt-docker up -d --build
```

Projects created by `nuxi-docker` use Postgres 15. **Changing the Postgres version doesn't convert an existing database**, and the container will refuse to start with the old data. To move to Postgres 18, first export your data while the old version is running:

```bash
npx nuxt-docker exec -T postgres pg_dumpall -U postgres > backup.sql
```

Check that `backup.sql` contains your data. Then, in `docker-compose.yml`, change the image to `postgres:18` and rename the volume so that the old one is kept, noting that it is now mounted at `/var/lib/postgresql`:

```yaml
services:
  postgres:
    image: postgres:18
    volumes:
      - postgres18:/var/lib/postgresql

volumes:
  postgres18:
    driver: local
```

Finally, start it and import the data:

```bash
npx nuxt-docker up -d
npx nuxt-docker exec -T postgres psql -U postgres < backup.sql
```

The error `role "postgres" already exists` is expected, and can be ignored. If you changed `POSTGRES_USER`, use that instead of `postgres` after `-U`.

## Development

```bash
npm test          # quick tests, which don't need Docker
test/smoke.sh     # creates and runs a project in real containers
```

To release, push a version tag, wait for the tests to pass, then run `npm publish`.
