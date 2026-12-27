// Shared by the Cloudflare Worker, Pages build and loopback test server.
// The app runs directly on its own origin. The
// inline bot is constructed locally from the release bundle as a Blob.
export const securityHeaders = Object.freeze({
  'Content-Security-Policy': [
    "default-src 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
    "script-src 'self'",
    "script-src-attr 'none'",
    "style-src 'self'",
    "style-src-attr 'none'",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "font-src 'self'",
    "img-src 'self' data:",
    "media-src 'self' data:",
    "manifest-src 'self'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy':
    'camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Permitted-Cross-Domain-Policies': 'none',
})
