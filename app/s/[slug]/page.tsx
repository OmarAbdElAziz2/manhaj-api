import React from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { loadPublicSite } from "@/lib/site";
import { SiteView } from "@/lib/site-view";

export const dynamic = "force-dynamic";

async function baseUrl() {
  const h = headers();
  const host = h.get("x-forwarded-host") || h.get("host") || "manhaj-eta.vercel.app";
  const proto = h.get("x-forwarded-proto") || "https";
  return `${proto}://${host}`;
}

export async function generateMetadata({ params }: { params: { slug: string } }): Promise<Metadata> {
  const data = await loadPublicSite(params.slug);
  if (!data) return { title: "الأكاديمية مش موجودة" };
  const base = await baseUrl();
  const seo = data.site.seo || {};
  const title = seo.title || data.tenant.name;
  const description = seo.description || `${data.tenant.name} — كورسات ومحتوى تعليمي.`;
  const url = `${base}/s/${params.slug}`;
  const image = seo.ogImage || undefined;
  return {
    title,
    description,
    keywords: seo.keywords || undefined,
    alternates: { canonical: url },
    robots: data.state === "archived" ? { index: false, follow: false } : { index: true, follow: true },
    openGraph: {
      title, description, url, siteName: data.tenant.name, locale: "ar_EG", type: "website",
      images: image ? [{ url: image }] : undefined,
    },
    twitter: { card: "summary_large_image", title, description, images: image ? [image] : undefined },
  };
}

export default async function PublicSitePage({ params }: { params: { slug: string } }) {
  const data = await loadPublicSite(params.slug);
  const base = await baseUrl();

  if (!data) {
    return (
      <main style={{ fontFamily: "system-ui, sans-serif", padding: 40, textAlign: "center", direction: "rtl" }}>
        <h1>الأكاديمية مش موجودة</h1>
        <p>اتأكد من لينك الأكاديمية.</p>
      </main>
    );
  }

  const ldOrg = {
    "@context": "https://schema.org",
    "@type": "EducationalOrganization",
    name: data.tenant.name,
    url: `${base}/s/${data.tenant.slug}`,
    description: data.site.seo?.description || undefined,
  };
  const ldCourses = data.courses.slice(0, 12).map((c) => ({
    "@context": "https://schema.org",
    "@type": "Course",
    name: c.title,
    description: c.subtitle || `${c.title} — ${data.tenant.name}`,
    provider: { "@type": "Organization", name: data.tenant.name, sameAs: `${base}/s/${data.tenant.slug}` },
    url: `${base}/s/${data.tenant.slug}/c/${c.id}`,
    offers: c.price > 0
      ? { "@type": "Offer", price: String(c.price), priceCurrency: "EGP", availability: "https://schema.org/InStock" }
      : { "@type": "Offer", price: "0", priceCurrency: "EGP", availability: "https://schema.org/InStock" },
  }));
  const ldBreadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "منهاج", item: base },
      { "@type": "ListItem", position: 2, name: data.tenant.name, item: `${base}/s/${data.tenant.slug}` },
    ],
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ldOrg) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ldCourses) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ldBreadcrumb) }} />
      <SiteView data={data} />
    </>
  );
}
