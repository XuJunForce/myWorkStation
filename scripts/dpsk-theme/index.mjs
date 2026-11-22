import {readFileSync} from 'node:fs';
// Apply the parent's palette before the client plugin tree mounts.
export function apply(ctx) {
  ctx.on('webserver/index-inject', table => {
    table.push({kind:'style',text:readFileSync(new URL('../../web/src/dpskEmbed.css',import.meta.url),'utf8')});
    table.push({kind:'script',placement:'head',text:`
      if (window.parent !== window && /^mws-dpsk-(light|dark)$/.test(window.name)) {
        const scheme = window.name.slice('mws-dpsk-'.length);
        document.documentElement.style.colorScheme = scheme;
        document.documentElement.dataset.mwsDpskTheme = scheme;
      }
    `});
    table.push({kind:'script',placement:'body',text:`
      const scheme = document.documentElement.dataset.mwsDpskTheme;
      if (scheme) {
        document.body.toggleAttribute('data-ds-dark-theme', scheme === 'dark');
      }
    `});
  });
}
