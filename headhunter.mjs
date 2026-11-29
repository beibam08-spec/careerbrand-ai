// Decode only documented markers. Raw headers, bodies and challenge URLs stay
// server-side and are never included in diagnostics.
const oauthFailures = new Map([
  ['token_expired', 'HH_TOKEN_EXPIRED'],
  ['token_revoked', 'HH_TOKEN_REVOKED'],
  ['application_not_found', 'HH_APPLICATION_NOT_FOUND'],
  ['user_auth_expected', 'HH_TOKEN_SCOPE']
]);
const captchaHosts = new Set(['hh.ru','www.hh.ru','hh.kz','www.hh.kz','api.hh.ru']);

function captchaRedirect(response) {
  if (response.status < 300 || response.status >= 400) return false;
  const location = response.headers.get('location');
  if (!location) return false;
  try {
    const url = new URL(location, 'https://api.hh.ru');
    return url.protocol === 'https:' && captchaHosts.has(url.hostname) &&
      /^\/account\/captcha\/?$/.test(url.pathname);
  } catch {
    return false;
  }
}

function retryAfterSeconds(value) {
  if (!value) return null;
  const seconds = /^\d+$/.test(value) ? Number(value)
    : Math.ceil((Date.parse(value) - Date.now()) / 1000);
  return Number.isSafeInteger(seconds) ? Math.max(0, seconds) : null;
}

async function readErrors(response) {
  if (!response.body) return [];
  if (!response.headers.get('content-type')?.toLowerCase().includes('json')) {
    await response.body.cancel().catch(() => {});
    return [];
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let body = '';
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > 16_384) {
        await reader.cancel();
        return [];
      }
      body += decoder.decode(value, {stream:true});
    }
    const parsed = JSON.parse(body + decoder.decode());
    return Array.isArray(parsed?.errors) ? parsed.errors : [];
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    return [];
  } finally {
    reader.releaseLock();
  }
}

function failureCode(response, errors, tokenConfigured) {
  const status = response.status;
  if (errors.some(e => e?.type === 'captcha_required') || captchaRedirect(response))
    return 'HH_CAPTCHA_REQUIRED';
  if (status === 429) return 'HH_RATE_LIMIT';
  if (status >= 300 && status < 400) return 'HH_REDIRECT';
  if (status === 400 && errors.some(e => e?.type === 'bad_user_agent')) return 'HH_BAD_USER_AGENT';

  if (status === 401 || status === 403) {
    const oauth = errors.filter(e => e?.type === 'oauth');
    for (const entry of oauth) {
      const code = oauthFailures.get(entry.value);
      if (code) return code;
    }
    if (status === 401 || oauth.length > 0)
      return tokenConfigured ? 'HH_TOKEN_REJECTED' : 'HH_TOKEN_MISSING';
    return 'HH_ACCESS_DENIED';
  }
  return 'HH_UNAVAILABLE';
}

export async function headHunterFailure(response, tokenConfigured) {
  const code = failureCode(response, await readErrors(response), tokenConfigured);
  const retry = code === 'HH_RATE_LIMIT' ? retryAfterSeconds(response.headers.get('retry-after')) : null;
  return Object.assign(new Error(code), {
    code, httpStatus:response.status, ...(retry === null ? {} : {retryAfterSeconds:retry})
  });
}
