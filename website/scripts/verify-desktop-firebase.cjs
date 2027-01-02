const { loadEnvConfig } = require("@next/env");

async function verifyDesktopFirebase(env, request = fetch) {
  const key = env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim();
  if (!key) throw new Error("Set NEXT_PUBLIC_FIREBASE_API_KEY before packaging Rearvy.");

  const url = new URL("https://identitytoolkit.googleapis.com/v1/projects");
  url.searchParams.set("key", key);
  let project;
  try {
    const response = await request(url, {
      headers: { Referer: "http://127.0.0.1:3010/" },
      signal: AbortSignal.timeout(15000),
      redirect: "error",
    });
    if (response.ok) project = await response.json();
  } catch {
    // Network exceptions may contain the request URL and key.
    throw new Error("Could not reach Firebase Authentication to validate desktop sign-in.");
  }
  if (!project) throw new Error("Firebase rejected the desktop API key. Check NEXT_PUBLIC_FIREBASE_API_KEY.");
  const expected = env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID?.trim() || "000000000000";
  if (String(project.projectId) !== expected) {
    throw new Error("The desktop API key belongs to a different Firebase project.");
  }
}

if (require.main === module) {
  loadEnvConfig(process.cwd(), false);
  verifyDesktopFirebase(process.env).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { verifyDesktopFirebase };
