const crypto = require('crypto');
const fetch = require('node-fetch');

const TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const BEARER_PATTERN = /^Bearer\s+([a-f0-9]{64})$/i;

function readCookie(header, name) {
    if (typeof header !== 'string' || header === '' || !name) return '';
    for (const part of header.split(';')) {
        const index = part.indexOf('=');
        if (index < 0) continue;
        if (part.slice(0, index).trim() !== name) continue;
        const raw = part.slice(index + 1).trim();
        try {
            return decodeURIComponent(raw);
        } catch (_) {
            return raw;
        }
    }
    return '';
}

function sessionToken(req, cookieName) {
    const headers = (req && req.headers) || {};
    const cookieToken = readCookie(headers.cookie, cookieName);
    if (TOKEN_PATTERN.test(cookieToken)) return cookieToken.toLowerCase();
    if (typeof headers.authorization === 'string') {
        const match = BEARER_PATTERN.exec(headers.authorization.trim());
        if (match) return match[1].toLowerCase();
    }
    return '';
}

async function verifyWithSessionEndpoint(authUrl, cookieName, token, timeoutMs = 5000) {
    try {
        const response = await fetch(authUrl, {
            method: 'GET',
            headers: {
                'Accept': 'application/json',
                'Cookie': `${cookieName}=${token}`,
            },
            redirect: 'manual',
            timeout: timeoutMs,
        });
        if (response.status === 401 || response.status === 403) return 'denied';
        if (response.status !== 200) return 'unavailable';
        const body = await response.json().catch(() => null);
        return body && body.ok === true && body.user ? 'ok' : 'denied';
    } catch (err) {
        return 'unavailable';
    }
}

function createSessionGuard(options = {}) {
    const cookieName = options.cookieName || process.env.ATASOFT_COOKIE_NAME || 'atasoft_session';
    const origin = String(options.authOrigin || process.env.ATC24_AUTH_ORIGIN || 'https://atc24radar.atasoft.xyz').replace(/\/+$/, '');
    const authUrl = options.authUrl || `${origin}/api-session.php`;
    const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 5000;
    const verify = options.verify || ((token) => verifyWithSessionEndpoint(authUrl, cookieName, token, timeoutMs));
    const deny = (res, status, error, message) => res.status(status).json({ ok: false, error, message });
    return function requireSession(req, res, next) {
        const token = sessionToken(req, cookieName);
        if (!token) {
            deny(res, 401, 'login_required', 'Sign in with Discord to view ATIS data.');
            return;
        }
        Promise.resolve()
            .then(() => verify(token, req))
            .then((outcome) => {
                if (outcome === 'ok') {
                    req.atc24Session = { tokenHash: crypto.createHash('sha256').update(token).digest('hex') };
                    next();
                    return;
                }
                if (outcome === 'denied') {
                    deny(res, 401, 'login_required', 'Sign in with Discord to view ATIS data.');
                    return;
                }
                deny(res, 503, 'auth_unavailable', 'The sign-in check is unavailable. Try again later.');
            })
            .catch(() => deny(res, 503, 'auth_unavailable', 'The sign-in check is unavailable. Try again later.'));
    };
}

module.exports = { createSessionGuard, readCookie, sessionToken, verifyWithSessionEndpoint };
