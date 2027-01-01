// Consumption plans may have no apps and no fixed charge. Require a known paid tier.
const paidTiers = new Set([
  'shared',
  'basic',
  'standard',
  'premium',
  'premiumv2',
  'premium0v3',
  'premiumv3',
  'premiummv3',
  'premiumv4',
  'premiummv4',
  'premiumcontainer',
  'isolated',
  'isolatedv2',
  'isolatedv4',
  'isolatedmv4',
  'elasticpremium',
  'workflowstandard',
]);

// A missing property does not establish that a resource is idle.
export function opportunities(index) {
  const candidates = [];
  const linkedPlans = new Set();
  for (const { info, fields } of index.values()) {
    const plan = fields.get('appServicePlanId') || fields.get('appServicePlan');
    if (!plan) continue;
    // Older reports may contain only a plan name. An ARM ID distinguishes groups.
    const target = plan.startsWith('/') ? plan : `${info.subscriptionId}/${plan}`;
    linkedPlans.add(target.replace(/\/$/, '').toLowerCase());
  }
  for (const { info, fields } of index.values()) {
    const type = info.type.toLowerCase();
    if (
      type === 'microsoft.compute/disks' &&
      fields.get('diskState')?.toLowerCase() === 'unattached' &&
      fields.get('managedBy') === ''
    )
      candidates.push({ ...info, reason: 'disk', detail: fields.get('diskSizeGB') || '' });
    if (
      type === 'microsoft.web/serverfarms' &&
      fields.get('numberOfSites') === '0' &&
      !linkedPlans.has(info.id.toLowerCase()) &&
      !linkedPlans.has(`${info.subscriptionId}/${info.name}`.toLowerCase()) &&
      paidTiers.has(fields.get('skuTier')?.toLowerCase())
    )
      candidates.push({ ...info, reason: 'plan', detail: fields.get('skuName') || '' });
    if (
      type === 'microsoft.compute/virtualmachines' &&
      fields.get('powerState')?.toLowerCase() === 'powerstate/stopped'
    )
      candidates.push({ ...info, reason: 'vm', detail: fields.get('vmSize') || '' });
  }
  return candidates;
}
