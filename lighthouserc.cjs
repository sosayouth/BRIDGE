module.exports = {
  ci: {
    collect: {
      startServerCommand: "node _tests/static-server.cjs 4173",
      startServerReadyPattern: "BRIDGE fixture listening",
      url: [
        "http://127.0.0.1:4173/",
        "http://127.0.0.1:4173/trainee.html?mode=observer"
      ],
      numberOfRuns: 1,
      settings: {
        chromeFlags: "--headless=new --no-sandbox --disable-dev-shm-usage"
      }
    },
    assert: {
      assertions: {
        "categories:performance": ["error", { minScore: 0.7 }],
        "categories:accessibility": ["error", { minScore: 0.85 }],
        "categories:best-practices": ["error", { minScore: 0.8 }],
        "categories:seo": ["warn", { minScore: 0.7 }],
        "errors-in-console": "warn",
        "resource-summary:script:size": ["error", { maxNumericValue: 450000 }],
        "resource-summary:total:size": ["error", { maxNumericValue: 1200000 }]
      }
    },
    upload: {
      target: "filesystem",
      outputDir: ".lighthouseci"
    }
  }
};
