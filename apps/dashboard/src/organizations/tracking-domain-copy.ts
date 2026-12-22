/** Accurate post-CNAME-check HTTPS copy. Backend DNS checks verify CNAME only. */
export const verifiedHttpsCopy = (hosted: boolean) =>
  hosted
    ? "CNAME verified. HTTPS certificates issue on first request."
    : "CNAME verified. Configure TLS in your reverse proxy for HTTPS.";
