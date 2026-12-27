import { loadDatabaseUrl } from '../config';
import { connect } from './client';
import { migrateDatabase } from './migrate';

const { db, close } = connect(loadDatabaseUrl(process.env));
try {
  await migrateDatabase(db);
  console.log('Migrations are up to date.');
} finally {
  await close();
}
