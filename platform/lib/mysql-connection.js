export function mysqlConnectionConfig(databaseUrl, env = process.env) {
  let parsed;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new Error("DATABASE_URL MySQL non valida");
  }
  if (!["mysql:", "mysql2:"].includes(parsed.protocol) || !parsed.hostname || !parsed.username || !parsed.pathname.slice(1)) {
    throw new Error("DATABASE_URL deve identificare host, utente e database MySQL");
  }
  return {
    host: parsed.hostname,
    port: Number(parsed.port || 3306),
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database: decodeURIComponent(parsed.pathname.slice(1)),
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    timezone: "Z",
    ssl: env.MYSQL_SSL === "true" ? { rejectUnauthorized: true } : undefined,
  };
}
