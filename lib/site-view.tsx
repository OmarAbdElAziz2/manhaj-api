import React from "react";
import { TEMPLATES, type PublicSite } from "./site";

const esc = (s: any) => String(s ?? "");

function money(n: any) {
  const v = Number(n || 0);
  return new Intl.NumberFormat("ar-EG", { maximumFractionDigits: 2 }).format(v);
}

export function SiteView({ data, preview = false }: { data: PublicSite; preview?: boolean }) {
  const site = data.site;
  const tpl = TEMPLATES.find((t) => t.id === site.template) || TEMPLATES[0];
  const brand = site.brandColor || tpl.brand;
  const accent = site.accentColor || tpl.accent;
  const sections = (site.sections || []).filter((s: any) => s.visible !== false);
  const courses = data.courses || [];

  const css = `
  :root{--bg:${tpl.bg};--surface:${tpl.surface};--ink:${tpl.ink};--muted:${tpl.muted};--brand:${brand};--accent:${accent};--radius:${tpl.radius}}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);font-family:${tpl.font};line-height:1.65;-webkit-font-smoothing:antialiased}
  a{color:inherit;text-decoration:none}
  .wrap{max-width:1140px;margin:0 auto;padding:0 20px}
  .nav{position:sticky;top:0;z-index:20;background:color-mix(in srgb, var(--bg) 88%, transparent);backdrop-filter:blur(10px);border-bottom:1px solid color-mix(in srgb, var(--ink) 8%, transparent)}
  .nav-in{display:flex;align-items:center;gap:14px;padding:12px 20px;max-width:1140px;margin:0 auto}
  .logo{display:flex;align-items:center;gap:10px;font-weight:800}
  .logo-mark{width:38px;height:38px;border-radius:12px;background:var(--brand);color:#fff;display:grid;place-items:center;font-weight:800}
  .nav-links{display:flex;gap:16px;margin-inline-start:auto;font-size:.92rem;color:var(--muted)}
  .btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;border-radius:999px;padding:11px 20px;font-weight:700;font-size:.92rem;border:1px solid transparent;cursor:pointer}
  .btn-primary{background:var(--brand);color:#fff}
  .btn-ghost{border-color:color-mix(in srgb, var(--ink) 18%, transparent);color:var(--ink)}
  .btn-accent{background:var(--accent);color:#1b1430}
  section{padding:56px 0}
  h1,h2,h3{margin:0;line-height:1.25;letter-spacing:-.01em}
  h1{font-size:clamp(2rem,5vw,3.4rem)}
  h2{font-size:clamp(1.4rem,3vw,2rem)}
  p{margin:0}
  .muted{color:var(--muted)}
  .eyebrow{display:inline-flex;align-items:center;gap:8px;font-size:.78rem;font-weight:700;color:var(--brand);background:color-mix(in srgb, var(--brand) 10%, transparent);padding:6px 12px;border-radius:999px}
  .hero-split{display:grid;grid-template-columns:1.15fr .85fr;gap:40px;align-items:center;padding:64px 0}
  .hero-centered{text-align:center;padding:72px 0;max-width:820px;margin:0 auto}
  .hero-overlay{position:relative;padding:96px 0;background:linear-gradient(120deg, color-mix(in srgb, var(--brand) 92%, #000), color-mix(in srgb, var(--accent) 55%, var(--brand)));color:#fff;border-radius:0}
  .hero-art{aspect-ratio:4/5;border-radius:calc(var(--radius) * 1.4);background:linear-gradient(160deg, color-mix(in srgb, var(--brand) 22%, var(--surface)), color-mix(in srgb, var(--accent) 26%, var(--surface)));display:grid;place-items:center;font-size:3rem;overflow:hidden}
  .hero-art img{width:100%;height:100%;object-fit:cover}
  .hero-actions{display:flex;gap:12px;flex-wrap:wrap;margin-top:22px}
  .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:18px}
  .card{background:var(--surface);border-radius:var(--radius);padding:20px;border:1px solid color-mix(in srgb, var(--ink) 8%, transparent);display:flex;flex-direction:column;gap:8px}
  .card h3{font-size:1.05rem}
  .badge{font-size:.72rem;font-weight:700;padding:4px 10px;border-radius:999px;background:color-mix(in srgb, var(--brand) 12%, transparent);color:var(--brand);align-self:flex-start}
  .trust{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:14px;background:var(--surface);border-radius:var(--radius);padding:22px;border:1px solid color-mix(in srgb, var(--ink) 8%, transparent)}
  .trust .v{font-size:1.5rem;font-weight:800;color:var(--brand)}
  .cat{display:flex;flex-direction:column;gap:6px;align-items:flex-start;background:var(--surface);border-radius:var(--radius);padding:16px;border:1px solid color-mix(in srgb, var(--ink) 8%, transparent)}
  .course-cover{aspect-ratio:16/10;border-radius:calc(var(--radius) * .8);background:linear-gradient(140deg, color-mix(in srgb, var(--brand) 20%, var(--surface)), color-mix(in srgb, var(--accent) 24%, var(--surface)));display:grid;place-items:center;font-weight:800;color:var(--brand)}
  .course-cover img{width:100%;height:100%;object-fit:cover;border-radius:inherit}
  .row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
  .price{font-weight:800}
  .split{display:grid;grid-template-columns:1fr 1fr;gap:36px;align-items:center}
  .quote{background:var(--surface);border-radius:var(--radius);padding:20px;border:1px solid color-mix(in srgb, var(--ink) 8%, transparent)}
  .stars{color:var(--accent);font-size:.85rem;letter-spacing:2px}
  details{background:var(--surface);border-radius:calc(var(--radius) * .8);padding:14px 16px;border:1px solid color-mix(in srgb, var(--ink) 8%, transparent);margin-bottom:10px}
  summary{cursor:pointer;font-weight:700}
  .cta-band{background:linear-gradient(120deg, var(--brand), color-mix(in srgb, var(--accent) 60%, var(--brand)));color:#fff;border-radius:calc(var(--radius) * 1.2);padding:40px;display:flex;gap:20px;align-items:center;justify-content:space-between;flex-wrap:wrap}
  .news{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}
  .news input{flex:1;min-width:220px;padding:12px 16px;border-radius:999px;border:1px solid color-mix(in srgb, var(--ink) 18%, transparent);background:var(--surface);color:var(--ink);font:inherit}
  footer{border-top:1px solid color-mix(in srgb, var(--ink) 10%, transparent);padding:34px 0;color:var(--muted);font-size:.88rem}
  .foot-grid{display:grid;grid-template-columns:1.4fr 1fr 1fr;gap:24px}
  .preview-bar{position:fixed;inset-inline:0;bottom:0;background:#111;color:#fff;padding:10px 16px;font-size:.85rem;display:flex;gap:12px;justify-content:center;z-index:50}
  @media(max-width:860px){.hero-split,.split,.foot-grid{grid-template-columns:1fr}.hero-art{aspect-ratio:16/11}.nav-links{display:none}}
  @media(max-width:560px){section{padding:38px 0}.cta-band{padding:26px}}
  `;

  const nav = (
    <div className="nav">
      <div className="nav-in">
        <a className="logo" href={`/s/${data.tenant.slug}`}>
          {site.logoUrl ? (
            <img src={site.logoUrl} alt={data.tenant.name} style={{ height: 34, width: "auto", borderRadius: 8 }} />
          ) : (
            <span className="logo-mark">{site.logoText || data.tenant.name.charAt(0)}</span>
          )}
          <span>{data.tenant.name}</span>
        </a>
        <div className="nav-links">
          <a href="#courses">الكورسات</a>
          <a href="#about">عن المدرس</a>
          <a href="#faq">أسئلة</a>
        </div>
        <a className="btn btn-primary" href="#join" style={{ marginInlineStart: "auto" }}>دخول / حساب جديد</a>
      </div>
    </div>
  );

  const renderSection = (s: any) => {
    const p = s.props || {};
    switch (s.type) {
      case "hero": {
        const inner = (
          <>
            {p.eyebrow ? <span className="eyebrow">{esc(p.eyebrow)}</span> : null}
            <h1 style={{ marginTop: 14 }}>{esc(p.title || data.tenant.name)}</h1>
            {p.subtitle ? <p className="muted" style={{ marginTop: 14, fontSize: "1.05rem", maxWidth: 620 }}>{esc(p.subtitle)}</p> : null}
            <div className="hero-actions">
              {p.primaryLabel ? <a className="btn btn-primary" href={esc(p.primaryHref || "#courses")}>{esc(p.primaryLabel)}</a> : null}
              {p.secondaryLabel ? <a className="btn btn-ghost" href={esc(p.secondaryHref || "#join")}>{esc(p.secondaryLabel)}</a> : null}
            </div>
          </>
        );
        if (tpl.hero === "overlay") {
          return (
            <div className="hero-overlay">
              <div className="wrap" style={{ display: "grid", gridTemplateColumns: "1.1fr .9fr", gap: 30, alignItems: "center" }}>
                <div>{inner}</div>
                <div className="hero-art" style={{ background: "rgba(255,255,255,.08)" }}>
                  {site.heroImage || p.image ? <img src={site.heroImage || p.image} alt="" /> : "🎓"}
                </div>
              </div>
            </div>
          );
        }
        if (tpl.hero === "centered") {
          return <div className="wrap"><div className="hero-centered">{inner}</div></div>;
        }
        return (
          <div className="wrap">
            <div className="hero-split">
              <div>{inner}</div>
              <div className="hero-art">{site.heroImage || p.image ? <img src={site.heroImage || p.image} alt="" /> : "📚"}</div>
            </div>
          </div>
        );
      }
      case "trust":
        return (
          <div className="wrap">
            <div className="trust">
              {(p.items || []).map((it: any, i: number) => (
                <div key={i}><div className="v">{esc(it.value)}</div><div className="muted" style={{ fontSize: ".85rem" }}>{esc(it.label)}</div></div>
              ))}
            </div>
          </div>
        );
      case "categories":
        return (
          <div className="wrap" id="categories">
            <h2>{esc(p.title || "التصنيفات")}</h2>
            <div className="cards" style={{ marginTop: 20 }}>
              {(p.items || []).map((it: any, i: number) => (
                <div className="cat" key={i}>
                  <span className="badge">{esc(it.badge || "مسار")}</span>
                  <strong>{esc(it.title)}</strong>
                  {it.hint ? <span className="muted" style={{ fontSize: ".86rem" }}>{esc(it.hint)}</span> : null}
                </div>
              ))}
            </div>
          </div>
        );
      case "courses": {
        const limit = Number(p.limit) || 6;
        const list = courses.slice(0, limit);
        return (
          <div className="wrap" id="courses">
            <div className="row" style={{ justifyContent: "space-between", marginBottom: 18 }}>
              <h2>{esc(p.title || "الكورسات")}</h2>
              {p.subtitle ? <span className="muted">{esc(p.subtitle)}</span> : null}
            </div>
            {list.length === 0 ? (
              <div className="card"><strong>الكورسات بتتجهّز</strong><span className="muted">أول ما تنشر كورس هيظهر هنا.</span></div>
            ) : (
              <div className="cards">
                {list.map((c) => {
                  const final = Math.round((Number(c.price || 0) - (Number(c.price || 0) * Number(c.discountPercent || 0)) / 100) * 100) / 100;
                  return (
                    <a className="card" key={c.id} href={`/s/${data.tenant.slug}/c/${c.id}`}>
                      <div className="course-cover">{c.cover ? <img src={c.cover} alt="" /> : (c.subject || "كورس")}</div>
                      <span className="badge">{c.grade || "عام"}</span>
                      <h3>{esc(c.title)}</h3>
                      {c.subtitle ? <span className="muted" style={{ fontSize: ".86rem" }}>{esc(c.subtitle)}</span> : null}
                      <div className="row" style={{ justifyContent: "space-between", marginTop: 6 }}>
                        <span className="muted" style={{ fontSize: ".82rem" }}>{c.lessons} درس • {c.freeLessons} معاينة</span>
                        <span className="price">{final > 0 ? `${money(final)} ج.م` : "مجاني"}</span>
                      </div>
                    </a>
                  );
                })}
              </div>
            )}
          </div>
        );
      }
      case "about":
        return (
          <div className="wrap" id="about">
            <div className="split">
              <div>
                <h2>{esc(p.title || "عن المدرس")}</h2>
                <p className="muted" style={{ marginTop: 12, whiteSpace: "pre-wrap" }}>{esc(p.body || "")}</p>
                {Array.isArray(p.bullets) && p.bullets.length > 0 && (
                  <ul style={{ marginTop: 16, paddingInlineStart: 18, color: "var(--muted)" }}>
                    {p.bullets.map((b: any, i: number) => <li key={i} style={{ marginBottom: 6 }}>{esc(b)}</li>)}
                  </ul>
                )}
              </div>
              <div className="hero-art" style={{ aspectRatio: "4/3" }}>
                {p.image ? <img src={p.image} alt="" /> : "👩‍🏫"}
              </div>
            </div>
          </div>
        );
      case "testimonials":
        return (
          <div className="wrap">
            <h2>{esc(p.title || "آراء الطلاب")}</h2>
            <div className="cards" style={{ marginTop: 18 }}>
              {(p.items || []).map((it: any, i: number) => (
                <div className="quote" key={i}>
                  <div className="stars">{"★".repeat(Math.max(1, Math.min(5, Number(it.rating) || 5)))}</div>
                  <p style={{ marginTop: 8 }}>{esc(it.text)}</p>
                  <strong style={{ fontSize: ".85rem", color: "var(--muted)" }}>— {esc(it.name || "طالب")}</strong>
                </div>
              ))}
            </div>
          </div>
        );
      case "faq":
        return (
          <div className="wrap" id="faq">
            <h2>{esc(p.title || "أسئلة متكررة")}</h2>
            <div style={{ marginTop: 18 }}>
              {(p.items || []).map((it: any, i: number) => (
                <details key={i}><summary>{esc(it.q)}</summary><p className="muted" style={{ marginTop: 8 }}>{esc(it.a)}</p></details>
              ))}
            </div>
          </div>
        );
      case "blog":
        return (
          <div className="wrap">
            <h2>{esc(p.title || "مقالات")}</h2>
            <div className="cards" style={{ marginTop: 18 }}>
              {(p.items || []).map((it: any, i: number) => (
                <div className="card" key={i}><span className="badge">{esc(it.tag || "مقال")}</span><h3>{esc(it.title)}</h3><p className="muted" style={{ fontSize: ".88rem" }}>{esc(it.excerpt)}</p></div>
              ))}
            </div>
          </div>
        );
      case "cta":
        return (
          <div className="wrap">
            <div className="cta-band">
              <div>
                <h2 style={{ color: "#fff" }}>{esc(p.title || "ابدأ دلوقتي")}</h2>
                {p.body ? <p style={{ opacity: 0.9, marginTop: 8 }}>{esc(p.body)}</p> : null}
              </div>
              <a className="btn btn-accent" href={esc(p.href || "#join")}>{esc(p.label || "سجّل")}</a>
            </div>
          </div>
        );
      case "newsletter":
        return (
          <div className="wrap">
            <div className="card" style={{ padding: 28 }}>
              <h2>{esc(p.title || "خليك على اطلاع")}</h2>
              <p className="muted" style={{ marginTop: 6 }}>{esc(p.body || "ابعت إيميلك ونبلغك بالجديد.")}</p>
              <form className="news" method="post" action={`/s/${data.tenant.slug}/subscribe`}>
                <input name="email" type="email" placeholder="إيميلك" required />
                <button className="btn btn-primary" type="submit">اشترك</button>
              </form>
            </div>
          </div>
        );
      default:
        return null;
    }
  };

  return (
    <div>
      <style dangerouslySetInnerHTML={{ __html: css }} />
      {nav}
      {data.state === "archived" && (
        <div style={{ background: "#7f1d1d", color: "#fff", padding: "12px 20px", textAlign: "center", fontWeight: 700 }}>
          الموقع متوقف مؤقتًا — الأكاديمية محتاجة تجديد الباقة. البيانات محفوظة وهترجع زي ما هي.
        </div>
      )}
      {data.state === "draft" && !preview && (
        <div style={{ background: "#92400e", color: "#fff", padding: "12px 20px", textAlign: "center", fontWeight: 700 }}>
          الموقع لسه مسودة — المدرس لسه منشرهوش.
        </div>
      )}
      {sections.map((s: any) => <section key={s.id}>{renderSection(s)}</section>)}
      <div className="wrap" id="join" style={{ paddingBottom: 40 }}>
        <div className="card" style={{ padding: 28, alignItems: "center", textAlign: "center" }}>
          <h2>ابدأ من هنا</h2>
          <p className="muted" style={{ marginTop: 6 }}>سجّل حسابك أو ادخل بكود الدخول اللي المدرس بعته لك.</p>
          <a className="btn btn-primary" style={{ marginTop: 14 }} href={`https://omarabdelaziz2.github.io/manhaj-web/s/?t=${data.tenant.slug}`}>
            دخول الطلاب
          </a>
        </div>
      </div>
      <footer>
        <div className="wrap foot-grid">
          <div>
            <strong style={{ color: "var(--ink)" }}>{data.tenant.name}</strong>
            <p style={{ marginTop: 6 }}>منصة تعليمية مبنية على منهاج.</p>
          </div>
          <div>
            <strong style={{ color: "var(--ink)" }}>روابط</strong>
            <p style={{ marginTop: 6 }}><a href="#courses">الكورسات</a></p>
            <p><a href="#faq">الأسئلة</a></p>
          </div>
          <div>
            <strong style={{ color: "var(--ink)" }}>تواصل</strong>
            <p style={{ marginTop: 6 }}>{data.teacher?.name ? `مع ${data.teacher.name}` : ""}</p>
          </div>
        </div>
      </footer>
      {preview && <div className="preview-bar">معاينة مسودة — دي مش النسخة المنشورة</div>}
    </div>
  );
}
