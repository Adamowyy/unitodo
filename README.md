# UniTodo

A self-hosted task and note manager for a small team or for one person working alone. Work is
organised into project groups: each group holds a kanban board with tasks, subtasks, priorities and
due dates, plus notes with comments. Groups are joined through invite codes and a user only ever
sees the groups they belong to.

The interface ships in **English (default)** and **Polish**, switched from the navbar. Every string
lives in `i18n/index.js`, one table per language, so a third language is one more table there.

![The dashboard: groups in categories, each card with its note and open task counters](docs/dashboard.jpg)

<sub>The dashboard groups projects by category. Every card carries its note and open task counters, and the language switcher sits in the navbar next to the dark mode toggle.</sub>

## At a glance

| | |
|---|---|
| Backend | Node.js (>= 20), Express, serverless-ready `server.js` |
| Database | PostgreSQL (Neon or any Postgres), plain SQL, no ORM |
| Views | EJS + Tailwind CSS (CDN), dark mode by default |
| Sessions | JWT in an httpOnly cookie, bcrypt password hashes |
| Languages | `en` (default), `pl` |
| Desktop | Electron wrapper for Windows (NSIS installer or portable exe) |
| Tests | `node --test`, no database required |

## What it does

- **Project groups**: group cards with categories, member counts and live task counters.
- **Tasks**: Todo / In progress / Done board, drag and drop on desktop, buttons on touch devices.
- **Subtasks**: checklists inside a task, with their own edit and delete actions.
- **Priorities and due dates**: four priority levels, overdue dates highlighted.
- **Search, sort, filter**: full-text search over titles and content, sorting by date, priority,
  title or due date, filter by status, and a "hide done" switch.
- **Notes and comments**: notes per group, comments with an author and a delete action.
- **Emoji reactions** on tasks, and live sync that notices changes made by other people.
- **Collaboration**: invite codes, member list, owner and member roles.
- **Admin panel**: user, group and item counters, recent registrations, password reset with a
  forced change on first login, account deletion.
- **Privacy policy page**: a generic template for whoever operates the instance.

## API

A JSON API lets a bot or a script read and add tasks with an API key instead of a login session.
A key belongs to one user and sees exactly the groups that user is a member of, so no extra access
rules are needed. Every response is JSON.

### Keys

Keys are created from the command line and stored only as a SHA-256 hash; the plain key is printed
once and cannot be recovered later.

```bash
node db/migrate-v8.js                                       # creates the api_keys table
node scripts/api-key.js create <userId or username> Pat    # prints the key once
node scripts/api-key.js list                               # id, owner, preview, last used, revoked
node scripts/api-key.js revoke <keyId>                     # the key stops working immediately
```

Send the key on every request, either header works:

```bash
curl https://your-instance.example/api/v1/groups -H "Authorization: Bearer ut_..."
curl https://your-instance.example/api/v1/groups -H "X-API-Key: ut_..."
```

### Endpoints

A key works for the whole board, not just reading: it can add and edit tasks, tick them off,
delete them, add subtasks and manage groups and their categories.

- `GET /api/v1/me`: the user the key belongs to.
- `GET /api/v1/groups`: groups with role, member, task and note counters.
- `GET /api/v1/categories`: the distinct categories the user's groups already use.
- `POST /api/v1/groups`: creates a group owned by the key's user. Body: `name` (required),
  `description`, `category`. Returns `201` with the group.
- `PATCH /api/v1/groups/:id`: renames or moves a group. Body: any of `name`, `description`,
  `category` (an empty string clears the category). Only the group owner may call it, another
  member gets `403`.
- `GET /api/v1/groups/:id/tasks?status=todo|in_progress|done&q=text`: root tasks of a group, each
  with its `subtasks` array.
- `POST /api/v1/groups/:id/tasks`: adds a task. Body: `title` (required), `content`, `priority`
  (1-4), `status` (`todo`, `in_progress`, `done`), `due_date` (`YYYY-MM-DD`), `assigned_to`
  (a member of the group). Returns `201` with the created task.
- `GET /api/v1/tasks/:id`: one task with its subtasks.
- `PATCH /api/v1/tasks/:id`: edits a task in place. Body: any of `title`, `content`, `priority`,
  `status`, `due_date` (`null` or `""` clears it), `assigned_to` (a member id, or `null`).
  Setting `status` to `done` marks the task completed, any other status clears `is_completed`.
  Returns the updated task.
- `DELETE /api/v1/tasks/:id`: removes the task together with its subtasks.
- `POST /api/v1/tasks/:id/subtasks`: adds a subtask to a top level task. Body: `title`
  (required), `content`, `priority` (defaults to the parent's).

```bash
curl -X POST https://your-instance.example/api/v1/groups/2/tasks \
  -H "Authorization: Bearer ut_..." -H "Content-Type: application/json" \
  -d '{"title":"Check the bot logs","priority":3,"due_date":"2026-12-31"}'

curl -X PATCH https://your-instance.example/api/v1/tasks/84 \
  -H "Authorization: Bearer ut_..." -H "Content-Type: application/json" \
  -d '{"status":"done"}'

curl -X PATCH https://your-instance.example/api/v1/groups/2 \
  -H "Authorization: Bearer ut_..." -H "Content-Type: application/json" \
  -d '{"category":"Bots"}'
```

Errors come back as `{ "error": "unauthorized" | "bad_request" | "forbidden" | "not_found" | "rate_limited" | "server_error", "message": "..." }`.
A missing, unknown or revoked key is `401`, a group or task the user cannot see is `404`,
changing a group the user does not own is `403`.

Each key may send **120 requests per minute**; after that the API answers `429` with
`{ "error": "rate_limited", "retry_after_seconds": 60 }` and the standard `RateLimit` headers.
The counter lives in memory per server instance, so a deployed instance may allow slightly
more across cold starts.

## Screenshots

![The kanban board: Todo, In progress and Done, with subtasks and emoji reactions on the cards](docs/tasks.jpg)

<sub>Tasks move between the three columns by drag and drop on a desktop and by buttons on a touch screen. A card shows its priority, due date, assignee, subtask checklist and reactions.</sub>

![A note with its comment thread, each entry carrying its author and timestamp](docs/notes.jpg)

<sub>Notes belong to a group and keep their author and timestamp. Every note carries a comment thread, and a comment can be deleted by the person who can see it.</sub>

## Requirements

- Node.js 20 or newer
- A PostgreSQL database (a free Neon project is enough)

## Run it locally

```bash
npm install
cp .env.example .env      # or create .env by hand, see the variables below
npm run migrate           # creates the tables
npm run server            # http://localhost:3000
```

`npm run dev` runs through `vercel dev` instead, which is useful when you want the deployment
routing to match production.

### Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL_UNPOOLED` | yes | PostgreSQL connection string used by the app and the migrations |
| `DATABASE_URL` | fallback | used when `DATABASE_URL_UNPOOLED` is not set |
| `JWT_SECRET` | in production | signs the session tokens; the app refuses to start without it when `NODE_ENV=production` or on Vercel. Locally a well-known development secret is used |
| `ADMIN_USER_IDS` | no | comma-separated user ids that get the admin panel |
| `PORT` | no | local port, 3000 by default |
| `UNITODO_URL` | desktop only | address the desktop wrapper opens |

### Migrations

`npm run migrate` is idempotent, it creates the schema when it is missing. `db/migrate-v2.js` up to
`db/migrate-v8.js` are the incremental steps that were applied to the live database during
development and are kept for the record; a fresh install only needs `db/migrate.js`.

## Deploy

The app is built for Vercel with a Neon PostgreSQL database, and `vercel.json` routes every request
to `server.js`. Set the environment variables from the table above in the project settings, run the
migration against the production database once, and every commit on `main` becomes a deployment.

## Desktop wrapper

The Electron wrapper only opens a UniTodo deployment that already runs somewhere, so it needs to
know the address:

```bash
export UNITODO_URL=https://your-instance.example     # or create unitodo.config.json
npm start                                           # opens the window
npm run build                                       # NSIS installer into dist/
npm run build:portable                              # single portable exe instead
```

`unitodo.config.json` sits next to `package.json` and holds `{ "url": "https://your-instance.example" }`.
Without the variable or the file the app shows a message and quits instead of opening a blank window.
The wrapper opens external links in the system browser.

## Tests

```bash
npm test
```

The suite runs on `node --test` and needs no database: it checks the translation tables for
completeness, the form validation rules, the JWT helpers, and renders every view in both languages
to catch a template that would break at runtime. CI runs the same command on every push
(`.github/workflows/tests.yml`).

## Adding a language

1. Add the code to `LANGUAGES` in `i18n/index.js` and a locale to `LOCALES` for date formatting.
2. Copy the `en` table, translate the values, keep the keys. A missing key falls back to English.
3. The navbar builds the switcher from `LANGUAGES`, so nothing else is needed.

## Project layout

```
auth/          login, registration, password change, JWT middleware
db/            PostgreSQL pool and migrations
docs/          the screenshots used above
i18n/          every user-visible string, one table per language
lib/           shared validation rules
public/        front-end JavaScript, icons
routes/        dashboard, groups, notes, tasks, admin panel, api.js (key API)
scripts/       api-key.js, create, list and revoke API keys
views/         EJS templates (layout.ejs is the shell)
tests/         node --test suite
server.js      Express app, also the Vercel entry point
electron-main.js  desktop wrapper
```

## Licence

MIT, see `LICENSE`.

## Polski

UniTodo to samodzielnie hostowany menedżer zadań i notatek: grupy projektów, tablica kanban z
podzadaniami, priorytetami i terminami oraz notatki z komentarzami. Grupy dołącza się przez kod
zaproszenia, a każdy użytkownik widzi wyłącznie swoje grupy.

Interfejs jest dostępny w języku **angielskim (domyślnym)** i **polskim**, język przełącza się w
nawigacji, a wszystkie teksty leżą w `i18n/index.js`. Instalacja: `npm install`, `npm run migrate`,
`npm run server`. Wersja desktopowa (Electron, Windows) wymaga adresu wdrożenia w zmiennej
`UNITODO_URL` albo w pliku `unitodo.config.json`. Testy: `npm test`. Licencja: MIT.

API (klucz zamiast sesji): `node db/migrate-v8.js`, potem `node scripts/api-key.js create <użytkownik> <opis>`
wypisuje klucz raz; nagłówek `Authorization: Bearer <klucz>` albo `X-API-Key`. Endpointy: `GET /api/v1/groups`,
`POST /api/v1/groups`, `PATCH /api/v1/groups/:id`, `GET /api/v1/categories`, `GET /api/v1/groups/:id/tasks`,
`POST /api/v1/groups/:id/tasks`, `GET /api/v1/tasks/:id`, `PATCH /api/v1/tasks/:id`, `DELETE /api/v1/tasks/:id`,
`POST /api/v1/tasks/:id/subtasks`. Limit: 120 zapytań na minutę na klucz. Szczegóły wyżej.
