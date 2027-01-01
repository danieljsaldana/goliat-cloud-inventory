import { protectedRoute } from '../../../../server/route-access.mjs';
import { handleResourceHistory } from '../../../../server/insights/handlers.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = protectedRoute(handleResourceHistory, { route: '/api/insights/history/' });
