// Deploy this worker separately, with Cloudflare Access protecting production
// and preview URLs. The data API verifies the signed JWT independently.
export default {
  async fetch(request,env,ctx){
    const target='https://greedlord644.github.io';
    const token=request.headers.get('Cf-Access-Jwt-Assertion');
    const state=new URL(request.url).searchParams.get('state')||'';
    const headers={'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY'};
    if(!ctx.access||!token)return new Response('Authentication is required.',{status:403,headers});
    if(!/^[a-f0-9-]{36}$/.test(state))return new Response('Open Backup & Restore in GrooveScribe to sign in.',{headers});
    const nonce=crypto.randomUUID().replace(/-/g,'');
    headers['Content-Security-Policy']="default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'";
    const payload=JSON.stringify({type:'gs-backup-login',state,token}).replace(/</g,'\\u003c');
    return new Response(`<!doctype html><meta charset="utf-8"><title>GrooveScribe Backup</title><body style="font:16px system-ui;margin:40px"><h2>Signed in</h2><p>Return to GrooveScribe to finish connecting your private backup.</p><script nonce="${nonce}">if(window.opener){window.opener.postMessage(${payload},${JSON.stringify(target)});window.close();}</script></body>`,{headers});
  }
};
