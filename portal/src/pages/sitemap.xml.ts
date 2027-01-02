import { chapters } from '../data';
export function GET({ site }) {
  const paths = [
    '',
    'docs/',
    'docs/touchpad/',
    'docs/radial-menu/',
    'docs/crosshair/',
    'docs/steam-controller-2/',
    'download/',
    'controllers/',
    'changelog/',
    ...chapters.map((c) => 'docs/' + c.id + '/'),
  ];
  return new Response(
    '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      paths.map((p) => '<url><loc>' + new URL(p, site) + '</loc></url>').join('') +
      '</urlset>',
    { headers: { 'Content-Type': 'application/xml' } },
  );
}
