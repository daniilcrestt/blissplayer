'use strict';

// Some artwork CDNs permit display but not canvas reads. Only serve bounded
// raster images from known providers, without cookies or redirects.
const hosts = /(^|\.)(ytimg\.com|ggpht\.com|googleusercontent\.com|sndcdn\.com|mzstatic\.com)$/;
const maxBytes = 4 * 1024 * 1024;
async function coverResponse(source, signal, request) {
  try {
    const url = new URL(source);
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !hosts.test(url.hostname))
      return new Response(null, {status:403});
    const timeout = AbortSignal.timeout(7000);
    const result = await request(url.href, {
      credentials:'omit', redirect:'error', signal:signal ? AbortSignal.any([signal,timeout]) : timeout
    });
    const type = result.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (!result.ok || !result.body || !/^image\/(jpeg|png|webp|avif)$/.test(type) ||
        Number(result.headers.get('content-length')) > maxBytes) {
      await result.body?.cancel();
      return new Response(null, {status:415});
    }
    const chunks = [];
    let bytes = 0;
    for await (const chunk of result.body) {
      bytes += chunk.byteLength;
      if (bytes > maxBytes) return new Response(null, {status:413});
      chunks.push(chunk);
    }
    return new Response(Buffer.concat(chunks), {headers:{
      'Content-Type':type, 'X-Content-Type-Options':'nosniff', 'Content-Security-Policy':"default-src 'none'"
    }});
  } catch {
    return new Response(null, {status:502});
  }
}
module.exports = {coverResponse};
