import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { seoLocales, publishedPages, publicPath, pageMetadata, injectMetadata, sitemap, robots, siteOrigin } from '../scripts/seo.mjs';
import translations from '../app/seo/locales.json' with { type: 'json' };
import product from '../product.json' with { type: 'json' };

test('all requested languages have complete translated head content and correct canonical URLs', () => {
  assert.deepEqual(seoLocales.sort(), ['de', 'en', 'es', 'fi', 'fr', 'it', 'pl', 'pt', 'ru']);
  for (const locale of seoLocales) {
    assert.deepEqual(Object.keys(translations[locale]).sort(), Object.keys(translations.en).sort());
    for (const kind of ['app', 'help']) {
      const path = (locale === 'en' ? '/' : `/${locale}/`) + (kind === 'help' ? 'help.html' : '');
      const copy = pageMetadata(locale, { kind, path });
      const document = new JSDOM(injectMetadata('<html lang="en"><head><meta charset="UTF-8"><meta name="description" content="obsolete"><title>Old brand</title></head><body></body></html>', locale, { kind, path })).window.document;
      assert.equal(document.documentElement.lang, locale);
      assert.equal(document.querySelectorAll('title').length, 1);
      assert.equal(document.title, copy.title);
      assert.equal(document.querySelectorAll('meta[name=description]').length, 1);
      assert.equal(document.querySelector('meta[name=description]').content, copy.description);
      assert.equal(document.querySelector('meta[name=keywords]').content, copy.keywords);
      assert.equal(document.querySelector('meta[property="og:description"]').content, copy.description);
      assert.equal(document.querySelector('meta[name="twitter:description"]').content, copy.description);
      assert.equal(document.querySelector('meta[property="og:title"]').content, copy.title);
      assert.equal(document.querySelector('meta[name="twitter:title"]').content, copy.title);
      assert.equal(document.querySelector('link[rel=canonical]').href, product.siteOrigin + path);
      assert.equal(document.querySelector('meta[property="og:url"]').content, product.siteOrigin + path);
      assert.equal(document.querySelector('meta[property="og:locale"]').content, copy.socialLocale);
      assert(!document.head.textContent.includes('{product}'));
      if (locale !== 'en') assert.notEqual(copy.description, pageMetadata('en', { kind }).description);
    }
  }
});

test('discovery lists only published pages and supports an explicit legacy-host rollout', () => {
  for (const origin of [product.siteOrigin, product.legacySiteOrigin]) {
    const xml = new JSDOM(sitemap(origin), { contentType: 'application/xml' }).window.document;
    assert.deepEqual([...xml.querySelectorAll('loc')].map(node => node.textContent), publishedPages.map(page => origin+page.path));
    assert.equal(robots(origin), `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`);
    assert.equal(pageMetadata('en', { origin }).url, origin + '/');
  }
  assert.equal(publishedPages.length, 18);
  for(const page of publishedPages) {
    const once=injectMetadata('<html><head></head><body></body></html>',page.locale,page);
    const document=new JSDOM(injectMetadata(once,page.locale,page)).window.document;
    assert.equal(document.querySelectorAll('link[rel=canonical]').length,1);
    assert.equal(document.querySelectorAll('meta[property="og:url"]').length,1);
    const alternates=[...document.querySelectorAll('link[hreflang]')];
    assert.equal(alternates.length,10);
    for(const alternate of alternates)assert.equal(alternate.href,product.siteOrigin+publicPath(alternate.hreflang==='x-default'?'en':alternate.hreflang,page.kind));
  }
});

test('head values are escaped and invalid locales or URL components fail closed', () => {
  const name = 'Brand "><script>alert(1)</script>&';
  const document = new JSDOM(injectMetadata('<html><head></head><body></body></html>', 'en', { name })).window.document;
  assert.equal(document.querySelectorAll('script').length, 0);
  assert.equal(document.querySelector('meta[name=application-name]').content, name);
  for (const origin of ['http://example.org', 'https://user@example.org', 'https://example.org/a', 'https://example.org?x=1', 'https://example.org#x']) assert.throws(() => siteOrigin(origin));
  assert.throws(() => pageMetadata('__proto__'));
  assert.throws(() => pageMetadata('en', { path: '//evil.example/' }));
});
