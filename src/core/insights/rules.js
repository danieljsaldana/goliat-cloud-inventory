export const DEFAULT_RULES = {
  requiredTags: ['environment', 'cost_center'],
  naming: 'lowercase',
  prefix: '',
  httpsOnly: true,
  privateBlobs: true,
  tls: true,
};

// Only literal names and a finite set of checks. A rule never contains executable code.
export function parseRules(input) {
  if (
    !input ||
    Object.keys(input).some((key) => !Object.hasOwn(DEFAULT_RULES, key)) ||
    !Array.isArray(input.requiredTags) ||
    input.requiredTags.length > 12 ||
    input.requiredTags.some(
      (key) => typeof key !== 'string' || !key.trim() || key.length > 128 || /[\p{Cc},]/u.test(key),
    ) ||
    !['off', 'lowercase', 'hyphenated', 'prefix'].includes(input.naming) ||
    typeof input.prefix !== 'string' ||
    (input.naming === 'prefix' && !/^[a-zA-Z0-9._-]{1,40}$/.test(input.prefix)) ||
    ['httpsOnly', 'privateBlobs', 'tls'].some((key) => typeof input[key] !== 'boolean')
  )
    return null;
  const requiredTags = input.requiredTags.map((tag) => tag.trim());
  if (new Set(requiredTags.map((tag) => tag.toLowerCase())).size !== requiredTags.length)
    return null;
  return { ...input, requiredTags, prefix: input.naming === 'prefix' ? input.prefix : '' };
}

export function activeRules(config) {
  return [
    ...(config.requiredTags.length ? ['tags'] : []),
    ...(config.naming !== 'off' ? ['naming'] : []),
    ...['httpsOnly', 'privateBlobs', 'tls'].filter((rule) => config[rule]),
  ];
}
