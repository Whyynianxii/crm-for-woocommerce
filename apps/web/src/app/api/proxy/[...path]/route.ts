import { NextRequest, NextResponse } from 'next/server';

const API_INTERNAL_URL = (process.env.API_INTERNAL_URL ?? 'http://localhost:4000').replace(
  /\/+$/,
  '',
);

const MUTATING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

function isSameOriginMutationAllowed(req: NextRequest): boolean {
  if (!MUTATING_METHODS.has(req.method)) return true;
  const fetchSite = req.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return false;
  }
  const origin = req.headers.get('origin');
  if (origin) {
    const expectedOrigin = req.nextUrl.origin;
    const hostHeader = req.headers.get('host');
    if (origin !== expectedOrigin && (!hostHeader || !origin.endsWith(`://${hostHeader}`))) {
      return false;
    }
  }
  return true;
}

async function proxy(req: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  if (
    path.length < 3 ||
    path[0] !== 'api' ||
    path[1] !== 'v1' ||
    path.some((seg) => seg === '.' || seg === '..' || /[\r\n]/.test(seg))
  ) {
    return NextResponse.json({ message: 'Invalid proxy path' }, { status: 400 });
  }

  if (!isSameOriginMutationAllowed(req)) {
    return NextResponse.json({ message: 'CSRF origin check failed' }, { status: 403 });
  }

  const search = req.nextUrl.search;
  const targetUrl = `${API_INTERNAL_URL}/${path.join('/')}${search}`;

  const headers = new Headers();
  const contentType = req.headers.get('content-type');
  if (contentType) headers.set('content-type', contentType);
  const cookie = req.headers.get('cookie');
  if (cookie) headers.set('cookie', cookie);
  const auth = req.headers.get('authorization');
  if (auth) headers.set('authorization', auth);

  const wooSig = req.headers.get('x-wc-webhook-signature');
  if (wooSig) headers.set('x-wc-webhook-signature', wooSig);
  const wooDelivery = req.headers.get('x-wc-webhook-delivery-id');
  if (wooDelivery) headers.set('x-wc-webhook-delivery-id', wooDelivery);
  const wooTopic = req.headers.get('x-wc-webhook-topic');
  if (wooTopic) headers.set('x-wc-webhook-topic', wooTopic);

  const method = req.method;
  const body = method === 'GET' || method === 'HEAD' ? undefined : await req.arrayBuffer();

  const upstream = await fetch(targetUrl, {
    method,
    headers,
    body,
    redirect: 'manual',
  });

  const responseHeaders = new Headers();
  const upstreamType = upstream.headers.get('content-type');
  if (upstreamType) responseHeaders.set('content-type', upstreamType);
  const disp = upstream.headers.get('content-disposition');
  if (disp) responseHeaders.set('content-disposition', disp);

  const setCookie = upstream.headers.getSetCookie?.() ?? [];
  for (const c of setCookie) {
    responseHeaders.append('set-cookie', c);
  }

  const data = await upstream.arrayBuffer();
  return new NextResponse(data, {
    status: upstream.status,
    headers: responseHeaders,
  });
}

export const GET = proxy;
export const POST = proxy;
export const PATCH = proxy;
export const PUT = proxy;
export const DELETE = proxy;
