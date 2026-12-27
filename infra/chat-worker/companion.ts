export function desktopPage() {
  const nonce=crypto.randomUUID();
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Rearvy desktop pairing</title>
<style nonce="${nonce}">body{background:#080808;color:white;font:16px system-ui;max-width:32rem;margin:15vh auto;padding:2rem}button{font:inherit;padding:.6rem 1rem;border-radius:.6rem}</style>
<h1>Rearvy desktop pairing</h1>
<p>Pair only with your own Rearvy account. This tab shares its online status for up to one hour. It cannot access files or run commands.</p>
<p id="status" role="status">Open the private link from Rearvy on Android.</p>
<button disabled>Pair this desktop</button>
<script nonce="${nonce}">
const [id,initial]=location.hash.slice(1).split('.');
history.replaceState(null,'','/pair');
const button=document.querySelector('button'), message=document.querySelector('#status');
let key=initial, paired=false, timer;
if(id && key){button.disabled=false;message.textContent='Ready to pair.'}
async function send(action){
  clearTimeout(timer);
  button.disabled=true;
  try{
    const response=await fetch('/pair',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,key,action})});
    if(!response.ok)throw Error();
    const data=await response.json();
    if(action==='disconnect'){message.textContent='Disconnected.';button.hidden=true;return}
    if(action==='claim')key=data.key;
    paired=true;
    button.textContent='Disconnect';
    message.textContent='Connected. Keep this tab open and refresh Employees on Android.';
    timer=setTimeout(()=>send('heartbeat'),40000);
    button.disabled=false;
  }catch{
    message.textContent='Connection unavailable. Check your network and create a new link in Rearvy.';
  }
}
button.onclick=()=>send(paired?'disconnect':'claim');
</script></html>`,{headers:{
    "Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer",
    "Content-Security-Policy":`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`
  }});
}
