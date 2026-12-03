const urls = ['http://localhost:4000/api/v1/health', 'http://localhost:5173'];
await Promise.all(
  urls.map(async (url) => {
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
        if (response.ok) return;
      } catch {
        /* process may still be starting */
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw Error(`E2E service not ready: ${url}`);
  }),
);
