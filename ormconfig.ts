import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import { isAbsolute, join } from 'path';
import { entities } from './src/database/entities';
import { getDataDir, isValidSqlite } from './src/common/utils/paths.util';

// Carga el archivo .env correcto según el entorno
dotenv.config({
  path: process.env.NODE_ENV === 'production'
    ? 'backend/.env'
    : '.env',
});

const isProduction = process.env.NODE_ENV === 'production';
const dbType = (process.env.DB_TYPE || 'postgres').toLowerCase();

let source: DataSource;

if (dbType === 'sqlite') {
  const persistentDb = join(getDataDir(), 'pandora.sqlite');
  const configuredDb = process.env.DB_DATABASE;
  let dbPath = persistentDb;

  if (configuredDb) {
    dbPath = isAbsolute(configuredDb)
      ? configuredDb
      : join(process.cwd(), configuredDb);
    if (!isValidSqlite(dbPath)) {
      dbPath = persistentDb;
    }
  }

  if (!isValidSqlite(dbPath)) {
    throw new Error(`No se encontró una base SQLite válida en ${dbPath}`);
  }

  source = new DataSource({
    type: 'sqlite',
    database: dbPath,
    dropSchema: false,
    synchronize: false,
    entities,
    migrations: [join(__dirname, 'src', 'database', 'migrations', '*.ts')],
  });
} else {
  source = new DataSource({
    type: 'postgres',
    host: process.env.DB_HOST,
    port: parseInt(process.env.DB_PORT, 10) || 5432,
    database: process.env.DB_NAME,
    username: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    dropSchema: false,
    synchronize: !isProduction,
    entities: [
      isProduction
        ? join(__dirname, '**', '*.entity.js')
        : join(__dirname, 'src', '**', '*.entity.ts'),
    ],
    migrations: [
      isProduction
        ? join(__dirname, 'database', 'migrations', '*.js')
        : join(__dirname, 'src', 'database', 'migrations', '*.ts'),
    ],
  });
}

export default source;
