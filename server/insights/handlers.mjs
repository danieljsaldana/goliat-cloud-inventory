import { getInsights, getResourceHistory, InsightError } from './service.mjs';
import { storeRules } from './settings.mjs';
import { sameOrigin } from '../refresh/utils/sameOrigin.mjs';
import { getLogger } from '../logging/logger.mjs';
import { parseRules } from '../../src/core/insights/rules.js';

const headers = { 'Cache-Control': 'private, no-store' };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function respond(request, operation) {
  try {
    request.signal?.throwIfAborted();
    return Response.json(await operation(), { headers });
  } catch (error) {
    if (error instanceof InsightError)
      return Response.json({ error: error.message }, { status: error.status, headers });
    if (
      error?.name === 'AbortError' ||
      (request.signal?.aborted && error === request.signal.reason)
    )
      return Response.json({ error: 'insights_canceled' }, { status: 499, headers });
    getLogger().warn(
      { event: 'insights.unavailable', code: error?.code || error?.name },
      'Insights no disponible.',
    );
    return Response.json({ error: 'insights_unavailable' }, { status: 503, headers });
  }
}

async function readInput(request, env) {
  if (!sameOrigin(request, env)) throw new InsightError('invalid_origin', 403);
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')) || !request.body)
    throw new InsightError('invalid_rules');
  const chunks = [];
  const state = { size: 0 };
  for await (const chunk of request.body) {
    state.size += chunk.byteLength;
    if (state.size > 8192) throw new InsightError('invalid_rules', 413);
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const rules = parseRules(body?.rules);
    if (rules) return { rules, version: body.version };
  } catch {
    // Handle malformed JSON like a failed rule validation.
  }
  throw new InsightError('invalid_rules');
}

export function handleInsights(request, { read = getInsights, env = process.env } = {}) {
  return respond(request, async () => {
    const params = new URL(request.url).searchParams;
    for (const [key, value] of params) {
      const valid =
        key === 'view'
          ? ['overview', 'changes', 'savings', 'governance'].includes(value)
          : ['from', 'to', 'scope'].includes(key) && uuid.test(value);
      if (!valid || params.getAll(key).length !== 1) throw new InsightError('invalid_comparison');
    }
    const input = Object.fromEntries([...params].map(([key, value]) => [key, value.toLowerCase()]));
    if (request.method === 'POST') {
      if (request.auth?.authMode !== 'demo') throw new InsightError('preview_unavailable', 403);
      input.preview = (await readInput(request, env)).rules;
    }
    return read({ ...input, signal: request.signal });
  });
}

export function handleResourceHistory(request, { read = getResourceHistory } = {}) {
  return respond(request, async () => {
    const params = new URL(request.url).searchParams;
    const id = params.get('id');
    if (
      params.size !== 1 ||
      !id ||
      id.length > 2048 ||
      !uuid.test(id.split('/')[2]) ||
      !/^\/subscriptions\/[^/]+\/[^\p{Cc}]+$/iu.test(id)
    )
      throw new InsightError('invalid_resource');
    return read(id);
  });
}

export function handleRules(request, { save = storeRules, env = process.env } = {}) {
  return respond(request, async () => {
    const { rules, version } = await readInput(request, env);
    if (!Number.isSafeInteger(version) || version < 0 || version >= 2147483647)
      throw new InsightError('invalid_rules');
    const result = await save(rules, version);
    if (!result) throw new InsightError('rules_changed', 409);
    getLogger().info(
      {
        event: 'insights.rules.updated',
        objectId: request.auth?.identity?.objectId,
        version: result.version,
      },
      'Reglas de Insights actualizadas.',
    );
    return result;
  });
}
