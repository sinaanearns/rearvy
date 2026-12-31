(() => {
  const match = /^#([a-f0-9]{64})\.([a-zA-Z0-9_-]{43})$/.exec(location.hash);
  history.replaceState(null, "", location.pathname);
  const status = document.querySelector('[role="status"]');
  if (!match || location.origin !== "https://www.rearvy.com" || window.top !== window) {
    status.textContent = "Reopen the connection from Rearvy.";
    return;
  }
  const channel = new BroadcastChannel("rearvy-" + match[1]);
  channel.postMessage(match[2]);
  channel.close();
  status.textContent = "You can return to Rearvy.";
  window.close();
})();
