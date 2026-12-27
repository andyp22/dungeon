import { loadDatabaseUrl } from '../config';
import { openDatabase } from './open';

try {
  const { close } = await openDatabase(loadDatabaseUrl(process.env));
  await close();
  console.log('Migrations are up to date.');
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
