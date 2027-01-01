import { protectedRoute } from '../../../../../server/route-access.mjs';
import { handleRules } from '../../../../../server/insights/handlers.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const PUT = protectedRoute(handleRules, {
  route: '/api/admin/insights/rules/',
  requireAdministrator: true,
});
