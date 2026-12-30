# GrooveScribe short-link resolver

A stateless Worker for importing legacy share links in the GitHub Pages editor.
It accepts only recognized short-link URLs and resolves HTTP redirects without
fetching the final groove page. It does not store or log request bodies, receives
no browser cookies, and never handles backing tracks. Cross-origin responses
are restricted to the editor origin.

Deployment: Cloudflare Pages Free, project `groovescribe-link-resolver`,
at https://groovescribe-link-resolver.pages.dev. Direct upload (no connection
to GitHub): copy worker.mjs to _worker.js in a deployment directory containing
a minimal index.html, zip its contents, and upload the ZIP as a production
deployment of the Pages project. The editor uses POST /resolve. No database,
secrets, custom domain, GitHub authorization, or paid bindings are needed.
Run `npm test` before deploying. The original source is maintained here;
redeploy manually after changing the Worker.
