import { pricing } from "./pricing";
import { siteConfig, webUrl } from "./site";

type Node = { "@type": string; "@id"?: string; [key: string]: unknown };

/**
 * The home page's JSON-LD (issue #79): the product and who makes it, in schema.org terms.
 * Every value is something the page itself shows or carries: the name, the meta description,
 * the free allowance from its pricing section, the mark it declares as its icon (issue #515)
 * and the contact address in its footer.
 */
export function homeStructuredData(): { "@context": "https://schema.org"; "@graph": Node[] } {
  const base = webUrl();
  const organization = `${base}/#organization`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": organization,
        name: siteConfig.name,
        url: `${base}/`,
        logo: `${base}/apple-touch-icon.png`,
        email: siteConfig.contact.hello,
      },
      {
        "@type": "SoftwareApplication",
        name: siteConfig.name,
        url: `${base}/`,
        description: siteConfig.description,
        applicationCategory: "DeveloperApplication",
        publisher: { "@id": organization },
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "USD",
          url: `${base}/pricing`,
          description: `${pricing.freeMegabytes} MB and ${pricing.freeLibraries} libraries are free.`,
        },
      },
    ],
  };
}

/**
 * JSON for a <script type="application/ld+json"> block. Every "<" is escaped, so no value can
 * end the block early.
 */
export function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
