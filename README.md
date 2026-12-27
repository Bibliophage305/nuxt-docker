# Nuxi-Docker

Nuxi-Docker is a preconfigured Docker development environment for Nuxt.js projects, with a drop-in replacement for the Nuxt CLI.

Inspired by [Laravel Sail](https://laravel.com/docs/8.x/sail) and [Vessel](https://vessel.shippingdocker.com/).

## Quick Start

Create a new Nuxt.js project:

```bash
npx nuxi-docker init my-project
```

Bring up the Docker environment:

```bash
npx nuxi-docker up -d
```

Use `nuxi-docker` as a drop-in replacement for `nuxt`:

```bash
npx nuxi-docker dev
```

## Installation

### Creating a New Project

To create a new Nuxt.js project and set it up within the Nuxi-Docker environment:

```bash
npx nuxi-docker init <PROJECT> [options]
```

This command creates the project with [`create-nuxt`](https://nuxt.com/docs/getting-started/installation), then copies the necessary Docker configurations into it. Any options are passed to `create-nuxt`, for example to choose a template and package manager:

```bash
npx nuxi-docker init my-project --template minimal --packageManager pnpm
```

### Installing Nuxi-Docker in an Existing Nuxt Project

If you already have an existing Nuxt.js project and want to integrate it with the Nuxi-Docker environment, you can use the `install` command:

```bash
npx nuxi-docker install
```

This command sets up the necessary configurations and Docker environment within your current Nuxt project.

## Usage

### Starting the Docker Environment

To start the Docker environment:

```bash
npx nuxi-docker up -d
```

### Running Several Projects at Once

Each project needs its own ports on the host. Set them in the `.env` of the project:

```bash
APP_PORT=3001
HMR_PORT=24679
POSTGRES_PORT=5433
```

`HMR_PORT` is only used by versions of Nuxt before 4.5, which run hot module replacement on a separate port. For those versions, also tell Nuxt to use the same port in `nuxt.config.ts`. From 4.5 onwards this isn't needed:

```ts
export default defineNuxtConfig({
  vite: {
    server: {
      hmr: { port: Number(process.env.HMR_PORT) || 24678 },
    },
  },
});
```

Then recreate the containers with `npx nuxi-docker up -d`. If your `docker-compose.yml` was created by version 0.0.13 or earlier, first update the ports of `nuxt-app` to match the [current version](docker/docker-compose.yml).

### Commands Proxied to Nuxt

The following commands are proxied directly to the [Nuxt CLI](https://nuxt.com/docs/api/commands) in the app container:

- `add`
- `add-template`
- `analyze`
- `cleanup`
- `curl`
- `dev`
- `devtools`
- `docs`
- `generate`
- `info`
- `module`
- `prepare`
- `preview`
- `task`
- `test`
- `typecheck`
- `upgrade`

To use these commands, execute:

```bash
npx nuxi-docker <COMMAND> [args]
```

### Nuxt Build

To avoid collision with Docker Compose's `build`, use `nuxt-build` to run Nuxt's build in the app container:

```bash
npx nuxi-docker nuxt-build [args]
```

Any other Nuxt command can be run with `nuxt`. For example, `start` on its own is a Docker Compose command, so to run Nuxt's:

```bash
npx nuxi-docker nuxt start
```

The older names `nuxi` and `nuxi-build` still work, and do the same as `nuxt` and `nuxt-build`.

### Commands proxied to binaries in the app container

The commands `node`, `npm`, `npx`, `yarn`, `pnpm`, `pnpx`, `bun`, and `bunx` are proxied to the binaries in the app container. Use them by running:

```bash
npx nuxi-docker <COMMAND> [args]
```

### Shell Access

Initiate a terminal in the app container using:

```bash
npx nuxi-docker shell
```

### Postgres Operations

Commands prefixed with `postgres` are forwarded to the Postgres container:

- `npx nuxi-docker postgres [args]`: Execute Postgres-related commands.
- `npx nuxi-docker postgres shell`: Initiate a terminal in the Postgres container.
- `npx nuxi-docker psql [args]`: Open a Postgres CLI terminal in the Postgres container.

### Upgrading an Existing Project

`docker-compose.yml` is copied into your project, so it isn't changed when Nuxi-Docker is updated. The app image does come from Nuxi-Docker, so rebuild it to get the latest version of Node:

```bash
npx nuxi-docker up -d --build
```

Projects created by version 0.0.13 or earlier use Postgres 15. **Changing the Postgres version doesn't convert an existing database**, and the container will refuse to start with the old data. To move to Postgres 18, first export your data while the old version is running:

```bash
npx nuxi-docker exec -T postgres pg_dumpall -U postgres > backup.sql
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
npx nuxi-docker up -d
npx nuxi-docker exec -T postgres psql -U postgres < backup.sql
```

If you changed `POSTGRES_USER`, use that instead of `postgres` after `-U`.

### Docker Compose Proxy

Any other command is proxied to Docker Compose.
