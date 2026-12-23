const homepage = document.body;
const buttons = homepage.querySelectorAll('[data-angle]');
buttons.forEach(button => button.addEventListener('click', () => {
  const angle = Number(button.dataset.angle);
  buttons.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
  document.querySelector('#heading').style.transform = `rotate(${angle}deg)`;
  document.querySelector('#angle').replaceChildren(document.createTextNode(String(Math.abs(angle))), Object.assign(document.createElement('span'), {textContent:'°'}));
  const radians = angle * Math.PI / 180;
  document.querySelector('#turn-arc').setAttribute('d', `M200 35 A165 165 0 0 ${angle > 0 ? 1 : 0} ${200 + 165 * Math.sin(radians)} ${200 - 165 * Math.cos(radians)}`);
}));

// The updater publishes this manifest only after the mirrored release has been verified.
const releases = new URL('https://objectstorageapi.bja.sealos.run/xxnaqnbp-motionstudio/releases/');
fetch(new URL('latest.json', releases), {signal:AbortSignal.timeout(6000)})
  .then(response => {if(!response.ok) throw new Error('Release unavailable'); return response.json();})
  .then(release => {
    if(typeof release.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(release.version)) return;
    const version = release.version;
    const url = new URL(`v${version}/MotionStudio-${version}-x64-setup.exe`, releases);
    if(release.platforms?.['windows-x86_64-nsis']?.url !== url.href) return;
    const zip = new URL(`v${version}/MotionStudio-${version}-windows-x64.zip`, releases);
    const portable = release.platforms?.['windows-x86_64-portable']?.url === zip.href;
    const archive = homepage.querySelector('[data-portable]');
    if (archive) { archive.href = zip.href; archive.hidden = !portable; }
    for (const link of homepage.querySelectorAll('[data-download], #download-link')) {
      link.href = url.href;
      link.textContent = '下载 Windows 安装版';
    }
    const releaseNotes = homepage.querySelector('#release-notes');
    if (releaseNotes) releaseNotes.href = `https://github.com/hotuns/MotionStudio/releases/tag/v${version}`;
    homepage.querySelector('#release-info').textContent = `v${version} · Windows x64 · 推荐安装版 · Sealos 下载`;
  }).catch(() => {});

// The hosted guide lives in an inert template. Navigating to it must never
// open another HTML object, which some browsers treat as a download.
const template = document.querySelector('#guide-view');
if (template) {
  const homeTitle = document.title;
  const homeStyle = document.querySelector('link[rel="stylesheet"]');
  const guide = document.createElement('body');
  const prefix = '#guide/';
  function route() {
    const hash = location.hash;
    const reading = hash === '#guide' || hash.startsWith(prefix);
    if (!reading && document.body === homepage) return;
    // Browser scroll restoration can race the switch from the short home
    // page to the long guide on reload. The chapter URL owns its position.
    history.scrollRestoration = reading ? 'manual' : 'auto';
    homeStyle.disabled = reading;
    document.title = reading ? template.dataset.title : homeTitle;
    const next = reading ? guide : homepage;
    if (next !== document.body) document.body.replaceWith(next);
    if (reading && !guide.hasChildNodes()) {
      guide.append(template.content);
      initMotionGuide(prefix);
    }
    const id = reading ? hash.slice(prefix.length) : hash.slice(1);
    const target = document.getElementById(id) || document.getElementById(reading ? 'cover' : 'main');
    if (reading || id) target.scrollIntoView({behavior:'instant'});
    else window.scrollTo({top:0, behavior:'instant'});
  }
  // Re-selecting the current chapter after scrolling does not fire hashchange.
  guide.addEventListener('click', event => {
    const link = event.target.closest('a');
    if (link?.hash.startsWith(prefix) && link.hash === location.hash && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      route();
    }
  });
  window.addEventListener('hashchange', route);
  window.addEventListener('pageshow', event => {
    if (!event.persisted && document.body === guide) route();
  });
  route();
} else {
  // The unbuilt source tree also works when opened locally.
  for (const link of homepage.querySelectorAll('a[href="#guide"]')) link.href = '../docs/guide/index.html';
}
