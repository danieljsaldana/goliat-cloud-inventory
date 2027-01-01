import { activeRules } from '../../src/core/insights/rules.js';
import { readTags } from './resources.mjs';

function checkName(name, config) {
  if (config.naming === 'prefix') return name.startsWith(config.prefix);
  if (config.naming === 'hyphenated') return /^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(name);
  return /^[a-z0-9-]+$/.test(name);
}

function checkBoolean(value, expected) {
  if (!['true', 'false'].includes(value?.toLowerCase())) return null;
  return value.toLowerCase() === expected;
}

function score({ passed, failed }) {
  return passed + failed ? Math.round((100 * passed) / (passed + failed)) : null;
}

export function evaluateGovernance(index, config, details = true) {
  const rules = new Map(
    activeRules(config).map((id) => [id, { id, passed: 0, failed: 0, unknown: 0 }]),
  );
  const findings = [];
  const counts = { passed: 0, failed: 0, unknown: 0 };
  function record(info, key, result, detail = '') {
    const rule = rules.get(key);
    if (!rule) return;
    const status = result === null ? 'unknown' : String(result);
    const counter = { unknown: 'unknown', true: 'passed', false: 'failed' }[status];
    counts[counter]++;
    rule[counter]++;
    if (details && result === false) findings.push({ ...info, rule: key, detail });
  }
  for (const { info, fields, tagsJson } of index.values()) {
    const type = info.type.toLowerCase();
    if (rules.has('tags')) {
      const tags = readTags(tagsJson);
      const missing = config.requiredTags.filter(
        (tag) => !tags?.get(tag.toLowerCase())?.value.trim(),
      );
      record(info, 'tags', tags ? !missing.length : null, missing.join(', '));
    }
    if (rules.has('naming'))
      record(info, 'naming', info.name ? checkName(info.name, config) : null);
    const storage = type === 'microsoft.storage/storageaccounts';
    if (storage || type === 'microsoft.web/sites')
      record(info, 'httpsOnly', checkBoolean(fields.get('httpsOnly'), 'true'));
    if (storage) {
      record(info, 'privateBlobs', checkBoolean(fields.get('allowBlobPublicAccess'), 'false'));
      const tls = fields.get('minimumTlsVersion');
      const version = /^TLS(\d+)_(\d+)$/i.exec(tls);
      const sufficient =
        version && (Number(version[1]) > 1 || (version[1] === '1' && Number(version[2]) >= 2));
      record(info, 'tls', sufficient, tls);
    }
  }
  return {
    ...counts,
    score: score(counts),
    rules: [...rules.values()].map((item) => ({ ...item, score: score(item) })),
    findings,
  };
}
