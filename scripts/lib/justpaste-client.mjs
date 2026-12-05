/**
 * Minimal justpaste.it client (no official API: replicates the site's own JSON calls, the same
 * ones the unofficial JustPaste.py library uses): POST /api/v1/login, /api/v1/new-article,
 * /api/v1/save-article. Cookies are kept in memory only.
 *
 * Safety: the email / password are only ever sent in the login body. Nothing from a request is
 * logged; errors carry the HTTP status and the server's short error code, never a body dump.
 */
export const JP_ORIGIN = "https://justpaste.it";
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

/** Error with a machine-readable kind so the caller can decide: login | captcha | premium | api | network. */
export class JustpasteError extends Error {
  constructor(kind, message, extra = {}) {
    super(message);
    this.kind = kind;
    Object.assign(this, extra);
  }
}

export class JustpasteClient {
  constructor({ fetchImpl = fetch, origin } = {}) {
    this.fetch = fetchImpl;
    this.origin = origin || JP_ORIGIN;
    this.cookies = new Map();
  }

  cookieHeader() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  storeCookies(res) {
    const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    for (const line of list) {
      const [pair] = String(line).split(";");
      const i = pair.indexOf("=");
      if (i > 0) this.cookies.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  }

  async post(path, body) {
    let res;
    try {
      res = await this.fetch(`${this.origin}${path}`, {
        method: "POST",
        headers: {
          "user-agent": UA,
          accept: "application/json, text/plain, */*",
          "content-type": "application/json",
          origin: this.origin,
          referer: `${this.origin}/`,
          ...(this.cookies.size ? { cookie: this.cookieHeader() } : {}),
        },
        body: JSON.stringify(body ?? {}),
      });
    } catch (e) {
      throw new JustpasteError("network", `${path}: ${e.cause?.code || e.name || "network error"}`);
    }
    this.storeCookies(res);
    const data = await res.json().catch(() => ({}));
    return { status: res.status, ok: res.ok, data };
  }

  /** Log in. Throws JustpasteError("login") on a rejected login. The secrets are never echoed. */
  async login(email, password) {
    const { status, data } = await this.post("/api/v1/login", { email, password, rememberMe: true });
    if (data?.success === true) return true;
    if (data && typeof data === "object" && ("email" in data || "password" in data)) {
      const code = [data.email, data.password].filter((x) => typeof x === "string").join("/");
      throw new JustpasteError("login", `login ditolak (HTTP ${status}${code ? `, ${code}` : ""})`, { status });
    }
    throw new JustpasteError("login", `login gagal (HTTP ${status})`, { status });
  }

  /** Empty draft: id + secureCode, plus the account's premium level. Creates nothing public. */
  async newArticle() {
    const { status, ok, data } = await this.post("/api/v1/new-article", {});
    const a = data?.article;
    if (!ok || !a?.id || !a?.secureCode) throw new JustpasteError("api", `new-article gagal (HTTP ${status})`, { status });
    return {
      id: a.id,
      secureCode: a.secureCode,
      premiumLevel: String(a.premiumLevel || ""),
      loggedUser: data.premiumUser != null,
      premiumUserKeys: data.premiumUser && typeof data.premiumUser === "object" ? Object.keys(data.premiumUser) : [],
    };
  }

  /** Save (publish) a note. Resolves to the public URL. Throws "captcha" when a captcha is demanded. */
  async saveArticle(draft, { title, html, tags = [], privacy = "public", description = "", hideViews = false }) {
    const payload = {
      articleId: draft.id,
      secureCode: draft.secureCode,
      content: html,
      captcha: null,
      path: "",
      visibilityLevel: privacy,
      password: null,
      repeatPassword: null,
      tags,
      sharedUsers: [],
      title,
      linkSharingAllowed: false,
      description,
      articleViewRequiresCaptcha: false,
      hideViews,
      anonymizeOwner: false,
      expireAfterDate: null,
      expireAfterRead: false,
      isLoggedUser: true,
      tz: "Asia/Jakarta",
      sH: 1080,
      sW: 1920,
    };
    const { status, data } = await this.post("/api/v1/save-article", payload);
    if (data?.action === "captcha") throw new JustpasteError("captcha", "justpaste meminta captcha (Premium belum aktif?)", { status });
    if (data?.action === "redirect" && typeof data.url === "string" && data.url.startsWith("/")) {
      return `${this.origin}${data.url}`;
    }
    if (data?.success === false) {
      // Validation errors: field names + the site's short error codes only (e.g. tags: article.tags.tooMany).
      const fields = Object.entries(data)
        .filter(([k]) => k !== "success")
        .map(([k, v]) => `${k}:${typeof v === "string" ? v : Array.isArray(v) ? v.filter((x) => typeof x === "string").join("|") : "?"}`)
        .join(", ")
        .slice(0, 200);
      throw new JustpasteError("validation", `justpaste menolak isi catatan (${fields})`, { status });
    }
    const why = [data?.action, data?.error, data?.message].filter((x) => typeof x === "string").join(" ").slice(0, 120);
    throw new JustpasteError("api", `save-article gagal (HTTP ${status}${why ? `, ${why}` : ""})`, { status });
  }

  /** Public page HTML of a published note (for the post-publish check). */
  async getPage(url) {
    let res;
    try {
      res = await this.fetch(url, { headers: { "user-agent": UA, accept: "text/html" } });
    } catch (e) {
      throw new JustpasteError("network", `GET halaman: ${e.cause?.code || e.name || "network error"}`);
    }
    return { status: res.status, html: await res.text().catch(() => "") };
  }
}
