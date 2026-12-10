# Development seed data

`npm run seed:dev` (see `scripts/seed-dev.ts`) fills the **development** database with
a small data set for manual testing. It wipes every table first.

```bash
# against the Railway development environment
railway run -e development --service "MovieBoxing API" -- npm run seed:dev

# against a local Postgres
SEED_TARGET=dev npm run seed:dev
```

## Safety

The script refuses to run unless all three hold:

1. `RAILWAY_ENVIRONMENT_NAME=development`, or `SEED_TARGET=dev` is set explicitly
2. `NODE_ENV` is not `production`
3. the database contains **no** user outside `@seed.test`

Check 3 is the one that matters: production is full of real users, so the script
stops there even if the environment variables are wrong.

## Accounts

All three use the password **`DevPassword123!`**.

| Username | Email | Role |
|---|---|---|
| `admin` | `admin@seed.test` | UserId 1 — league commissioner, and the only id in `ADMIN_USER_IDS` |
| `rival` | `rival@seed.test` | ordinary member, use for permission tests |
| `bench` | `bench@seed.test` | ordinary member |

These credentials are public, in a public repository, on purpose. They are only ever
valid against a disposable development database. Never reuse them anywhere real.

`admin` being UserId 1 is load-bearing: the dev environment sets `ADMIN_USER_IDS=1`,
which is what gates the admin-only endpoints (`/movies/local-box-office-update`,
`/movies/test-profane`, `/leagues/snapshot`). The script aborts if the id comes out
differently.

## Content

- **20 movies** releasing over the next ~8 months, pulled from TMDB discover via
  `createMovieFromTMDBId`, so release-date handling matches production. Without a
  working `TMDB_API_KEY` it falls back to 20 synthetic movies with TMDB ids `900000+`.
- **"Draft Night"** — 3 teams, not yet drafted, `DraftUsersTurn = 1`. Use it to test
  starting a draft and making picks.
- **"Summer Season"** — 3 teams, fully drafted, started 30 days ago so free agency is
  open. Use it to test trades, slot swaps and free-agent pickups.
- **"Crossover A"** and **"Crossover B"** — 3 teams each, fully drafted, and holding
  the *same* 12 movies as each other and as "Summer Season". `UQ_TeamMovies_League_Movie`
  is per-league, so a movie can sit on a roster in several leagues at once. These two
  exist to prove that accepting a trade in one league leaves pending trades for the
  same movie in another league alone (MB-009). Nothing else in the smoke suite touches
  them, so their rosters stay predictable: team A belongs to `admin` and team B to
  `rival`.

Every league uses 3 starting slots and 1 bench slot, and every seeded movie releases
inside every league window, so any of them can be drafted.
