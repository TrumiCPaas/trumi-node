# Contributing

Check the [open issues](https://github.com/TrumiCPaas/trumi-node/issues) before reporting a bug or suggesting an improvement. For a new issue, describe what you expected, what happened, and how to reproduce it.

Create a branch in your fork and open a pull request against `main`. Explain what changed and how you tested it. Check links in the preview and use synthetic data in examples.

Run `npm ci --ignore-scripts` and `npm run check` from the repository root using Node.js 22 or 24. If you change an SDK operation, add a test using the local simulator or sample API responses. All tests must run without credentials or live deliveries.

For security issues, follow the [private reporting process](SECURITY.md).
