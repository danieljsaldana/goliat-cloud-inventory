import { protectedRoute } from '../../../server/route-access.mjs';
import { handleInsights } from '../../../server/insights/handlers.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = protectedRoute(handleInsights, { route: '/api/insights/' });
// Non-persistent rule preview for a signed-in demo session with seed data.
export const POST = protectedRoute(handleInsights, {
  route: '/api/insights/',
  requireSession: true,
});
