import product from '../product.json' with { type: 'json' };
import translations from '../app/seo/locales.json' with { type: 'json' };
import locales from '../app/src/i18n/locales.json' with { type: 'json' };

export const seoLocales = locales.map(locale => locale.code);
export const publicPath = (locale, kind = 'app') => {
  const entry = locales.find(item => item.code === locale);
  if (!entry || !['app', 'help'].includes(kind)) throw new Error('Unsupported public page.');
  return entry.path + (kind === 'help' ? 'help.html' : '');
};
export const publishedPages = locales.flatMap(({code: locale}) => ['app', 'help'].map(kind => ({locale, kind, path: publicPath(locale, kind)})));
const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export function siteOrigin(value = product.siteOrigin) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash || url.port)
    throw new Error('SEO origin must be a plain HTTPS origin.');
  return url.origin;
}

export function pageMetadata(locale, { kind = 'app', path = publicPath(locale, kind), origin = product.siteOrigin, name = product.displayName } = {}) {
  if (!Object.hasOwn(translations, locale)) throw new Error('Unsupported SEO locale.');
  if (path !== publicPath(locale, kind)) throw new Error('Unsupported public page.');
  const copy = translations[locale];
  return {
    locale, name, url: siteOrigin(origin) + path,
    title: `${name} — ${kind === 'help' ? copy.helpTitle : copy.title}`,
    description: (kind === 'help' ? copy.helpDescription : copy.description).replaceAll('{product}', name),
    keywords: name + ', ' + copy.keywords,
    socialLocale: copy.socialLocale,
  };
}

export function metadataHead(locale = 'en', options = {}) {
  const meta = pageMetadata(locale, options);
  const tag = (key, value, attribute = 'name') => `<meta ${attribute}="${key}" content="${escape(value)}" />`;
  return [
    `<title>${escape(meta.title)}</title>`,
    tag('description', meta.description), tag('keywords', meta.keywords),
    tag('application-name', meta.name), tag('robots', 'index, follow, max-image-preview:large'),
    `<link rel="canonical" href="${escape(meta.url)}" />`,
    ...locales.map(item => `<link rel="alternate" hreflang="${item.code}" href="${escape(siteOrigin(options.origin) + publicPath(item.code, options.kind))}" />`),
    `<link rel="alternate" hreflang="x-default" href="${escape(siteOrigin(options.origin) + publicPath('en', options.kind))}" />`,
    tag('og:type', 'website', 'property'), tag('og:site_name', meta.name, 'property'),
    tag('og:title', meta.title, 'property'), tag('og:description', meta.description, 'property'),
    tag('og:url', meta.url, 'property'), tag('og:locale', meta.socialLocale, 'property'),
    tag('twitter:card', 'summary'), tag('twitter:title', meta.title), tag('twitter:description', meta.description),
  ].join('\n    ');
}

export function injectMetadata(html, locale = 'en', options = {}) {
  // Trusted build templates only; user/project content never enters the page head.
  return html.replace(/<html\b[^>]*>/, `<html lang="${escape(locale)}">`)
    .replace(/<title>[\s\S]*?<\/title>/g, '')
    .replace(/<meta\b[^>]*>/gi, tag => /(?:name|property)\s*=\s*["'](?:description|keywords|application-name|robots|og:[^"']+|twitter:[^"']+)["']/i.test(tag) ? '' : tag)
    .replace(/<link\b[^>]*>/gi, tag => /rel\s*=\s*["'](?:canonical|alternate)["']/i.test(tag) ? '' : tag)
    .replace('</head>', `    ${metadataHead(locale, options)}\n  </head>`);
}

export function sitemap(origin = product.siteOrigin) {
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n' +
    publishedPages.map(page => `  <url><loc>${escape(siteOrigin(origin) + page.path)}</loc>` + [...locales.map(item => [item.code, publicPath(item.code, page.kind)]), ['x-default', publicPath('en', page.kind)]].map(([language,path]) => `\n    <xhtml:link rel="alternate" hreflang="${language}" href="${escape(siteOrigin(origin)+path)}" />`).join('') + '\n  </url>').join('\n') + '\n</urlset>\n';
}

export function robots(origin = product.siteOrigin) {
  return `User-agent: *\nAllow: /\n\nSitemap: ${siteOrigin(origin)}/sitemap.xml\n`;
}
