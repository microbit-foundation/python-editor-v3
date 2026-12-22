#!/usr/bin/env node
let baseUrl;
if (process.env.GITHUB_REPOSITORY_OWNER === "microbit-foundation") {
  // STAGE must be defined before this is imported
  const { bucketPrefix, hostname } = require("../deployment.cjs");
  baseUrl = `/${bucketPrefix}/`;
  // Used by index.html for og:image and the Crowdin in-context translation exit URL.
  console.log(`VITE_FULL_URL=https://${hostname}${baseUrl}`);
  // Used by index.html, which marks Foundation builds without it as noindex.
  // Every path is the same index.html, so all of them canonicalise to one URL:
  // the host root, which 302s to the current version and is the URL Google
  // already picks over /v/3.
  if (process.env.STAGE === "PRODUCTION" || process.env.STAGE === "BETA") {
    console.log("VITE_CANONICAL_URL=https://python.microbit.org/");
  }
} else {
  baseUrl = "/";
}

// Two env vars as BASE_URL seems to be blank when running jest even if we set it.
console.log(`BASE_URL=${baseUrl}`);
console.log(`E2E_BASE_URL=${baseUrl}`);
