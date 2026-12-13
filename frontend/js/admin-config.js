// Trusted Admin API only; never take this URL from query strings or localStorage.
// Local preview uses port 8001. A hosted frontend uses its own /api/admin proxy;
// configure that proxy (or set a trusted Admin HTTPS URL here) before deployment.
const ADMIN_API_BASE = ["localhost", "127.0.0.1"].includes(location.hostname)
  ? `${location.protocol}//${location.hostname}:8001`
  : "https://scamshield-ai-admin.onrender.com";
