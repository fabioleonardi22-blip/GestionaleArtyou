const backendUrl = process.env.BACKEND_URL;
if (!backendUrl) throw new Error("BACKEND_URL is required for this deployment");

const backend = new URL(backendUrl);
if (backend.protocol !== "https:" || !backend.hostname.endsWith(".up.railway.app")) {
  throw new Error("BACKEND_URL must be an HTTPS Railway service domain");
}

export const config = {
  version: 2,
  framework: null,
  buildCommand: "",
  installCommand: "",
  outputDirectory: ".",
  headers: [
    {
      source: "/(.*)",
      headers: [
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
        { key: "Cache-Control", value: "private, no-store" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "same-origin" },
        {
          key: "Content-Security-Policy",
          value:
            "default-src 'self'; base-uri 'self'; frame-ancestors 'none'; object-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'self'",
        },
        { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
        { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
      ],
    },
  ],
  rewrites: [
    { source: "/", destination: backend.origin + "/" },
    { source: "/:path*", destination: backend.origin + "/:path*" },
  ],
};
