import { execSync } from 'child_process';
export default async function () {
  const url = process.env.TEST_DATABASE_URL ?? 'postgresql://taxflow:taxflow@localhost:5432/taxflow_test?schema=public';
  execSync('npx prisma migrate deploy', { stdio: 'pipe', env: { ...process.env, DATABASE_URL: url } });
}
