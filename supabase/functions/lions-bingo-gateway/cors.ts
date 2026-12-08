const DEFAULT_ALLOWED_ORIGIN = "https://royandcat-cyber.github.io";

export function getAllowedOrigins(): string[] {
  const raw = Deno.env.get("ALLOWED_ORIGIN")?.trim();
  if (!raw) return [DEFAULT_ALLOWED_ORIGIN];
  return raw
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

export function buildCorsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type, x-line-id-token, x-gateway-token",
    "Access-Control-Max-Age": "86400",
  };
  if (origin) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

export function isOriginAllowed(origin: string | null): boolean {
  if (!origin) return true;
  const normalized = origin.replace(/\/+$/, "");
  return getAllowedOrigins().includes(normalized);
}
