import { Pool } from 'pg';

const pool = new Pool({
  host: 'localhost',
  database: 'ecoserve',
  port: 5432,
});

pool.query('ALTER TABLE "ngo_requests" ADD COLUMN "deliveredAt" TIMESTAMP(3);', (err, res) => {
  console.log(err || res);
  pool.end();
});
