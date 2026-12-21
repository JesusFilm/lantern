import pg from 'pg';

export function createDatabase(connectionString: string) {
  return createPool(connectionString, { statement_timeout: 3_000, query_timeout: 4_000 });
}

export function createMigrationDatabase(connectionString: string) {
  // Allow bounded lock waits and DDL, plus time to receive the server response via the proxy.
  return createPool(connectionString, { statement_timeout: 30_000, query_timeout: 35_000 });
}

function createPool(connectionString: string, limits: { statement_timeout: number; query_timeout: number }) {
  const pool = new pg.Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 3000,
    ...limits,
  });

  // Idle connections can fail independently of a request (e.g. PostgreSQL stops).
  pool.on('error', () => {
    console.error('An idle database connection failed.');
  });

  return pool;
}
