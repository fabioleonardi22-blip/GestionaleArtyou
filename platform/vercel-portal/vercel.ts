import { routes, deploymentEnv, type VercelConfig } from "@vercel/config/v1";

const backend = deploymentEnv("BACKEND_URL");

export const config: VercelConfig = {
  version: 2,
  framework: null,
  buildCommand: "",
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
    routes.rewrite("/", `${backend}/`),
    routes.rewrite("/:path*", `${backend}/:path*`),
  ],
};
