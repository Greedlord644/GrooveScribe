# GrooveScribe short-link resolver

A stateless Worker for importing legacy share links in the GitHub Pages editor.
It accepts only recognized short-link URLs and resolves HTTP redirects without
fetching the final groove page. It does not store or log request bodies, receives
no browser cookies, and never handles backing tracks. Cross-origin responses
are restricted to the editor origin.

Deployment: Cloudflare Workers Free plan, Worker name
`groovescribe-link-resolver`, repository root directory `short-link-resolver`,
production branch `master`, deploy command `npx wrangler deploy`. No database,
secrets, custom domain, or paid bindings are needed. Run `npm test` before
deploying.
