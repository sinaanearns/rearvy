import { NextRequest } from 'next/server';
import { isGlimsLoginOrigin } from '@/lib/glims/rearvy-identity';

export function GET(request: NextRequest) {
  const allowed = isGlimsLoginOrigin(request.nextUrl.searchParams.get('origin') ?? '', request.nextUrl.origin, process.env.GLIMS_LOGIN_ORIGINS, process.env.NODE_ENV !== 'production');
  return Response.json({ allowed }, { status: allowed ? 200 : 403, headers: { 'Cache-Control': 'no-store' } });
}
