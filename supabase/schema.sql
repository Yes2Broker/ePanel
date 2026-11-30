-- STEP 1 of 2. Run this whole file in Supabase -> SQL Editor -> "New query" -> Run.
-- Then run functions.sql. Both files are safe to re-run.
--
-- Every table has row level security ON and NO policies, and anon /
-- authenticated have no table privileges. The browser can therefore never
-- read or write a table directly — it can only call the functions in
-- functions.sql, and each of those checks the caller's session token.

create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Employees
-- ---------------------------------------------------------------------------
create table if not exists employees (
  id text primary key,
  name text not null,
  email text unique,
  mobile text,
  department text not null,
  role text not null check (role in ('Employee','HR','Admin')),
  designation text,
  salary numeric,
  joining_date date,
  manager text,
  status text not null default 'Active' check (status in ('Active','Inactive')),
  password_hash text not null
);

-- Upgrades for databases created before these columns/rules existed.
alter table employees alter column email drop not null;
-- ISO weekday of the employee's weekly off: 1 = Monday ... 7 = Sunday, null = none.
alter table employees add column if not exists week_off smallint default 7 check (week_off between 1 and 7);
-- Departments come from Lists (lists.sql), so any name is allowed now.
alter table employees drop constraint if exists employees_department_check;

-- Lists (lists.sql): the one place names are picked from. Projects live in the
-- projects table (reports.sql); everything else is here. "role" is a fixed meaning
-- that survives renames (departments: sales / tech / hr / admin / management;
-- visit types: first / revisit / closure / booking / rent).
create table if not exists list_items (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('location','source','visit_type','department','designation')),
  name text not null check (length(trim(name)) > 0),
  active boolean not null default true,
  role text,
  created_at timestamptz not null default now()
);
create unique index if not exists list_items_name_idx on list_items (kind, lower(name));
create unique index if not exists list_items_role_idx on list_items (kind, role) where role is not null;
alter table list_items enable row level security;
revoke all on list_items from anon, authenticated;
-- Lists' own projects (Hot & warm clients, Site Visits). Separate from the Daily Reports
-- projects table (reports.sql): adding a name in one never adds it to the other.
create table if not exists lists_projects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  status text not null default 'Active' check (status in ('Active','Closed')),
  created_at timestamptz not null default now()
);
create unique index if not exists lists_projects_name_idx on lists_projects (lower(name));
-- The project's usual Location (Lists), used to fill Location on Site Visits (project_location.sql).
alter table lists_projects add column if not exists location_id uuid references list_items(id);
alter table lists_projects enable row level security;
revoke all on lists_projects from anon, authenticated;
-- The text columns stay as the shown name (kept in step by lists.sql); the ids are the truth.
alter table employees add column if not exists department_id uuid references list_items(id);
alter table employees add column if not exists designation_id uuid references list_items(id);

create unique index if not exists employees_email_lower_idx on employees (lower(email));

-- ---------------------------------------------------------------------------
-- Login sessions. Only a SHA-256 hash of the token is stored, so a leaked
-- table dump can't be replayed as a login.
-- ---------------------------------------------------------------------------
create table if not exists sessions (
  token_hash text primary key,
  employee_id text not null references employees(id) on update cascade on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists sessions_employee_idx on sessions (employee_id);

-- ---------------------------------------------------------------------------
-- Failed sign-ins in a row, per email/code. 10 in a row locks it for 15
-- minutes; a successful sign-in clears it.
-- ---------------------------------------------------------------------------
create table if not exists login_attempts (
  login text primary key,
  failures int not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Per-employee module access. A missing row means "use the default for
-- this employee's role/department" (see private.default_permission).
-- ---------------------------------------------------------------------------
create table if not exists employee_permissions (
  employee_id text not null references employees(id) on update cascade on delete cascade,
  module text not null,
  enabled boolean not null,
  primary key (employee_id, module)
);

-- ---------------------------------------------------------------------------
-- Lock every table down.
-- ---------------------------------------------------------------------------
alter table employees enable row level security;
alter table sessions enable row level security;
alter table login_attempts enable row level security;
alter table employee_permissions enable row level security;

revoke all on employees, sessions, login_attempts, employee_permissions
  from anon, authenticated;

-- ---------------------------------------------------------------------------
-- No accounts are created here. Load your team with a seed file (see
-- README), or create the first Admin by hand:
--
--   insert into employees (id, name, email, department, role, password_hash)
--   values ('EMP001', 'Your Name', 'you@example.com', 'Admin', 'Admin',
--           extensions.crypt('a-strong-password', extensions.gen_salt('bf')));
-- ---------------------------------------------------------------------------
