import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const DEMO_WEBAPI_TOKEN_LOCAL_PATH = 'scripts/demo-webapi-token.local.mjs';

const TOKEN_DECLARATION = /^export\s+const\s+DEMO_WEBAPI_TOKEN\s*=\s*(['"])([^'"\r\n]*)\1\s*;?$/;
const TOKEN_VALUE = /^[A-Za-z0-9_-]{32,}$/;

export function readLocalDemoWebApiToken({ projectRoot = process.cwd() } = {}) {
  const localPath = resolve(projectRoot, DEMO_WEBAPI_TOKEN_LOCAL_PATH);
  let source;
  try {
    source = readFileSync(localPath, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new Error(`Set DEMO_WEBAPI_TOKEN in ${DEMO_WEBAPI_TOKEN_LOCAL_PATH}.`);
    }
    throw new Error(
      `The local WebAPI token file could not be read: ${DEMO_WEBAPI_TOKEN_LOCAL_PATH}.`
    );
  }

  const lines = source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('//'));
  if (lines.length !== 1) {
    throw new Error(`The local token file must contain only DEMO_WEBAPI_TOKEN.`);
  }

  const match = lines[0].match(TOKEN_DECLARATION);
  const token = match?.[2];
  if (!token || !TOKEN_VALUE.test(token)) {
    throw new Error(`Set a valid DEMO_WEBAPI_TOKEN in ${DEMO_WEBAPI_TOKEN_LOCAL_PATH}.`);
  }
  return token;
}
