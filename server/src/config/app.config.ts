import { z } from 'zod';
import { assertDemoDatabaseSelection } from './demo-mode.js';

const configSchema = z.object({
  server: z.object({
    port: z.number().default(3000),
    env: z.enum(['development', 'production', 'test']).default('development'),
    host: z.string().default('0.0.0.0')
  }),
  database: z.object({
    path: z.string().default('./data/hogaria.sqlite'),
    walMode: z.boolean().default(true),
    cacheSize: z.number().default(-2000) // 2MB in KB (negative)
  }),
  auth: z.object({
    jwtSecret: z.string().default('your-secret-key-change-in-production'),
    jwtExpiresIn: z.string().default('24h'),
    refreshTokenExpiresIn: z.string().default('7d'),
    bcryptRounds: z.number().default(10)
  }),
  cors: z.object({
    origin: z.string().default('http://localhost:4200')
  }),
  // 600 por minuto Y por sesion, no 100 globales cada un cuarto de hora: ver
  // `createApp` para el porque del cambio de clave.
  rateLimit: z.object({
    windowMs: z.number().default(60 * 1000), // 1 minute
    max: z.number().default(600)
  }),
  ai: z.object({
    defaultProvider: z.enum(['openai', 'custom']).default('custom'),
    timeout: z.number().default(30000),
    maxRetries: z.number().default(3)
  }),
  geocoding: z.object({
    storeEndpoint: z.string().url().default('https://nominatim.openstreetmap.org/search'),
    storeNearbyEndpoint: z.string().url().default('https://overpass-api.de/api/interpreter'),
    storeUserAgent: z
      .string()
      .trim()
      .min(1)
      .max(256)
      .default('HogarIA/1.0 (https://github.com/juanjoGonDev/HogarIA)'),
    storeAttribution: z.string().trim().min(1).max(256).default('© OpenStreetMap contributors'),
    storeAttributionUrl: z.string().url().default('https://www.openstreetmap.org/copyright')
  }),
  memory: z.object({
    maxHeapSize: z.number().default(256), // MB
    warningThreshold: z.number().default(0.85),
    criticalThreshold: z.number().default(0.95),
    checkInterval: z.number().default(30000) // 30 seconds
  })
});

type Config = z.infer<typeof configSchema>;

const PUBLISHED_KEYS = [
  'dev-secret-key-change-in-production',
  'change-this-to-a-secure-secret-key'
];

/** With a key that is readable in this repository, anyone could sign in as anyone. */
export function signingKey(env: NodeJS.ProcessEnv = process.env): string {
  const key = env.JWT_SECRET || PUBLISHED_KEYS[0];
  if (env.NODE_ENV === 'production' && PUBLISHED_KEYS.includes(key)) {
    throw new Error('JWT_SECRET must be set to a private random value in production');
  }
  return key;
}

function loadConfig(): Config {
  const databasePath = process.env.DATABASE_PATH || './data/hogaria.sqlite';
  assertDemoDatabaseSelection({ mode: process.env.HOGARIA_DEMO_MODE, databasePath });

  const rawConfig = {
    server: {
      port: parseInt(process.env.PORT || '3000', 10),
      env: process.env.NODE_ENV || 'development',
      host: process.env.HOST || '0.0.0.0'
    },
    database: {
      path: databasePath,
      walMode: process.env.DB_WAL_MODE !== 'false',
      cacheSize: parseInt(process.env.DB_CACHE_SIZE || '-2000', 10)
    },
    auth: {
      jwtSecret: signingKey(),
      jwtExpiresIn: process.env.JWT_EXPIRES_IN || '24h',
      refreshTokenExpiresIn: process.env.REFRESH_TOKEN_EXPIRES_IN || '7d',
      bcryptRounds: parseInt(process.env.BCRYPT_ROUNDS || '10', 10)
    },
    cors: {
      origin: process.env.CORS_ORIGIN || 'http://localhost:4200'
    },
    rateLimit: {
      windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || String(60 * 1000), 10),
      max: parseInt(process.env.RATE_LIMIT_MAX || '600', 10)
    },
    ai: {
      defaultProvider: process.env.AI_DEFAULT_PROVIDER || 'custom',
      timeout: parseInt(process.env.AI_TIMEOUT || '30000', 10),
      maxRetries: parseInt(process.env.AI_MAX_RETRIES || '3', 10)
    },
    geocoding: {
      storeEndpoint: process.env.STORE_GEOCODER_URL || 'https://nominatim.openstreetmap.org/search',
      storeNearbyEndpoint:
        process.env.STORE_NEARBY_ENDPOINT || 'https://overpass-api.de/api/interpreter',
      storeUserAgent:
        process.env.STORE_GEOCODER_USER_AGENT ||
        'HogarIA/1.0 (https://github.com/juanjoGonDev/HogarIA)',
      storeAttribution: process.env.STORE_GEOCODER_ATTRIBUTION || '© OpenStreetMap contributors',
      storeAttributionUrl:
        process.env.STORE_GEOCODER_ATTRIBUTION_URL || 'https://www.openstreetmap.org/copyright'
    },
    memory: {
      maxHeapSize: parseInt(process.env.MAX_HEAP_SIZE || '256', 10),
      warningThreshold: parseFloat(process.env.MEMORY_WARNING_THRESHOLD || '0.85'),
      criticalThreshold: parseFloat(process.env.MEMORY_CRITICAL_THRESHOLD || '0.95'),
      checkInterval: parseInt(process.env.MEMORY_CHECK_INTERVAL || '30000', 10)
    }
  };

  return configSchema.parse(rawConfig);
}

export const config = loadConfig();
