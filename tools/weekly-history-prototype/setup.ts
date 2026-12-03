// One-time setup for the issue 320 scratch database, using the local Compose owner.
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { createDatabase } from "../../server/database.js";
import { bootstrapDatabaseRoles } from "../../server/database-privileges.js";
import { prepareLocalAccount } from "../../server/local-access.js";
import { migrate } from "../../server/schema.js";

const ownerUrl = new URL(process.env.DATABASE_URL!);
if (ownerUrl.hostname !== "127.0.0.1" || ownerUrl.port !== "55439" || process.env.LANTERN_ENV !== "local")
  throw Error("Use the local Compose owner for prototype setup.");
const planning = process.argv.includes("--planning");
const name = planning ? "lantern_planning_trial_320" : "lantern_weekly_history_320";
const prefix = planning ? "lh320_planning" : "lh320";
const roles = {runtime:prefix+"_runtime", admin:prefix+"_admin", migration:prefix+"_migration"};
const owner = createDatabase(ownerUrl.href);
const target = new URL(ownerUrl);
target.pathname = "/" + name;
const bootstrap = createDatabase(target.href);
try {
  await owner.query("CREATE DATABASE "+name);
  await bootstrapDatabaseRoles(bootstrap,{...roles,expectedDatabase:name,schema:"lantern",requireEmpty:true});
  const scoped = (role: string) => {
    const url = new URL(target);
    url.searchParams.set("options","-c role="+role+" -c search_path=lantern");
    return createDatabase(url.href);
  };
  const migrator = scoped(roles.migration), admin = scoped(roles.admin);
  try {
    await migrate(migrator,roles);
    const id = await prepareLocalAccount(admin);
    await admin.query("UPDATE users SET name=$2 WHERE id=$1",[id, planning ? "Ellis Lane" : "Rowan Vale"]);
  } finally { await migrator.end(); await admin.end(); }
  const password = randomUUID();
  await bootstrap.query("ALTER ROLE "+roles.runtime+" LOGIN PASSWORD '" + password + "'");
  target.username = roles.runtime;
  target.password = password;
  await writeFile(planning ? ".env.history-planning" : ".env.history", "DATABASE_URL="+target.href+"\nLANTERN_ENV=local\nLOCAL_ACCESS=1\nHOST=127.0.0.1\nPORT="+(planning ? 45322 : 45320)+"\n",
    {mode:0o600,flag:"wx"});
} finally { await bootstrap.end(); await owner.end(); }
