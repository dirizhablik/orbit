import { execFileSync } from "node:child_process";

// Maps `supabase status -o env` output into the variables the tests read.
export default function setup() {
  if (
    process.env.SUPABASE_URL &&
    process.env.SUPABASE_PUBLISHABLE_KEY &&
    process.env.SUPABASE_SECRET_KEY
  ) {
    return;
  }
  let out: string;
  try {
    out = execFileSync("pnpm", ["supabase", "status", "-o", "env"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    throw new Error("Local Supabase is not running. Run pnpm db:start.");
  }
  const env = Object.fromEntries(
    out.split("\n").flatMap((line) => {
      const m = /^([A-Z_]+)="?(.*?)"?$/.exec(line.trim());
      return m?.[1] && m[2] !== undefined ? [[m[1], m[2]]] : [];
    }),
  );
  const url = env.API_URL;
  const publishable = env.PUBLISHABLE_KEY ?? env.ANON_KEY;
  const secret = env.SECRET_KEY ?? env.SERVICE_ROLE_KEY;
  if (!url || !publishable || !secret) {
    throw new Error("Local Supabase is not running. Run pnpm db:start.");
  }
  process.env.SUPABASE_URL = url;
  process.env.SUPABASE_PUBLISHABLE_KEY = publishable;
  process.env.SUPABASE_SECRET_KEY = secret;
}
